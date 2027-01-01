/**
 * dsh-vibe-guard — the middle permission tier between workspace-write and
 * danger-full-access.
 *
 * Policy layer only: no core changes, no new sandbox backend, no named permission
 * preset (`custom` and `auto` are reserved names in the permission-presets config
 * table and custom presets cannot be persisted). It layers on the two real knobs —
 * `workspace-write` + `ask` — and adds four things dsh does not have:
 *
 *   1. a command classifier as a `tools/pre-execute` listener (the vibe-check stage),
 *   2. a secrets review that the LLM decides (no hard deny tier; a user deny rule
 *      still wins),
 *   3. default-deny network gating with a per-session domain allowlist,
 *   4. per-tool capability declarations with per-session grants,
 *   plus an append-only, agent-unwritable trust ledger where "always allow" is
 *   scoped to the exact parsed command, not a glob.
 *
 * This file is the only one that touches the harness runtime: the policy core
 * (src/guard.ts) is plain classes so the decision path can be driven against the
 * real tools pipeline in tests.
 *
 * @module dsh-vibe-guard
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { BlockAssembler } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

import { VibeGuard, capabilitiesForTool, statusScope, type VibeGuardView } from './guard.ts'
import { DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { createGate, createAnswerer, createDenialRewriter, justifyOutcome, justifyToolCall } from './gate/index.ts'
import { buildRoutes } from './routes.ts'
import { TOOL_DEFINITIONS } from './tools.ts'
import { RuleStore, type SourceCheck } from './rules.ts'
import { UserTextTracker } from './user-text.ts'
import { Reflector, REVIEW_SYSTEM, reviewPrompt, parseVerdictDetail, mergedRulesheet, resolveReviewRoute, type ReviewInput } from './reflect/index.ts'
import { collectProjectRules, type ProjectRulesConfig } from './project-rules.ts'
import { classify, resolvePath } from './classifier/index.ts'
import { discoverMemoryRoots } from './memory.ts'
import z from '@deepseek-ai/schemastery'
import { Telemetry, type TelemetryConfig } from './tools/telemetry.ts'
import { Trajectory, loadAppendRecord } from './trajectory.ts'
import type { Decision, Outcome, Provenance } from './audit.ts'
import type { Tier } from './tier.ts'
import type { EffectClass } from './classifier/index.ts'
import { dirname } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { RULES_FILE, TIER_FILE } from './paths.ts'
import { RULESHEET_FILE, RulesheetStore } from './rulesheet-store.ts'
import { GUIDE_BLOCK_NOTE } from './strings.ts'
import { CALL_MAP_CAP, setCapped } from './consts.ts'
import { logWarn, logError, setLogSink, logCounts } from './log.ts'

/**
 * Auto-approval reviewer config. The reviewer is a separate model call that fires
 * ONLY when the deterministic gate would block — that is the efficiency argument
 * against dsh Auto mode, which reviews every call.
 *
 * ROUTE: `provider`/`model` default to the SESSION's own model route: on a box
 * where the chat model already fills VRAM, a second model does not fit, and the
 * review call is rare enough (only flagged calls) that the session route is the
 * right default. Set them only when there is spare capacity for a dedicated
 * small model ("a spare small model on a box with VRAM to spare"). Each field is
 * independent: setting only `model` pins the model on the session's provider,
 * and vice versa. An unset or blank field falls back to the session route. At
 * startup the configured provider/model are checked against the host's model
 * registry and a mismatch is a logged warning (fail-soft — catalog membership
 * does not constrain routing, so a typo warns instead of disabling reviews).
 * A pin for ONE session (a session that should review on another model than the
 * deployment default) is set per session through
 * `POST /api/dsh-vibe-guard/review-route` and clears with an empty body.
 *
 * FREQUENCY: reviews fire only on FLAGGED calls (deliberate). The knobs below
 * tune how often that is: `classes` (which effect classes consult the reviewer
 * at all), `sampleRate` (what fraction of the flagged calls actually get a
 * review), `maxPerSession` (runaway cap) and `maxConsecutiveFailures`
 * (broken-route backstop). Defaults = today's behavior: every flagged call in
 * the configured classes is reviewed, up to the caps.
 */
export interface AutoReviewConfig {
  /** Default true. False = blocks go straight to the user (old behavior). */
  enabled?: boolean
  /** Optional route override; omit to review on the session's own model. */
  provider?: string
  model?: string
  /**
   * Adapter-owned reasoning effort for the review call (e.g. a thinking model's
   * low/medium effort id). Optional; omitted = the adapter's default. Only
   * carried when set — never invented, because effort ids are per-model.
   */
  reasoningEffort?: string
  /** Abort the review after this long, then fail closed to ask. Default 30s
   *  (was 15s: telemetry showed 9 fail-closed timeouts and a p99 right at the
   *  old cap — the local model can take >15s on a long prompt). */
  timeoutMs?: number
  /**
   * Which effect classes consult the reviewer. INFORMATIONAL since 2026-12-28
   * (2026-12-28): with the reviewer ON it judges EVERY flagged call, not just these —
   * "call them more often; they make better project-scoped decisions than hard
   * coded rules". The knob still shapes the deterministic tier (auto/ask/deny)
   * and is shown in the tab, but no longer hard-blocks anything itself.
   * Default: the SOFT trio.
   */
  classes?: string[]
  /**
   * What fraction of the FLAGGED calls the reviewer sees, in [0,1]. Default 1 =
   * every flagged call is reviewed (today's behavior). Lower = sample: a
   * skipped call is not judged softer, it blocks like any unreviewed
   * deterministic refusal. 0 = the reviewer never fires (same effect as
   * `enabled: false`, kept on the frequency axis).
   */
  sampleRate?: number
  /** Runaway guard: max auto-reviews per session. Default 200 (every flagged call is reviewed, so 50 was reachable in one long session). */
  maxPerSession?: number
  /** Consecutive reviewer failures after which the session stops auto-reviewing. Default 3. */
  maxConsecutiveFailures?: number
  /**
   * The rulesheet: standing allow / deny / environment rules the user wrote for
   * the reviewer. An allow rule is a standing authorization (the user already
   * decided), a deny rule a standing refusal. The built-in memory rule is always
   * present and cannot be removed. Merged with BUILTIN_RULES at review time.
   */
  rulesheet?: { allow?: string[]; deny?: string[]; environment?: string[] }
  /**
   * PROJECT RULES (TODO 2026-12-26): inject the project's own rules files — the
   * session workspace's AGENTS.md plus any `files` listed here — into the
   * reviewer prompt, so the reviewer judges against the SAME rules the agent
   * lives by instead of the old hardcoded personal sheet. Opt-in: the resolver
   * is only installed when this block is present. See project-rules.ts for the
   * budget and the file selection; the total injected text is char-capped.
   */
  projectRules?: ProjectRulesConfig
}

export class VibeGuardService extends Service {
  static inject = ['sessions', 'approval', 'sessionProjections']

  readonly core: VibeGuard

  constructor(
    ctx: Context,
    table: ClassTable,
    rulesFile: string | null = null,
    isUserText: SourceCheck = () => true,
    userText: UserTextTracker | null = null,
    rulesheetFile: string | null = null,
  ) {
    super(ctx, 'vibeGuard')
    this.core = new VibeGuard(table, new RuleStore(rulesFile, isUserText), userText, new RulesheetStore(rulesheetFile))
  }

  revoke(fingerprint: string): boolean {
    return this.core.revoke(fingerprint)
  }

  view(sessionId: string): VibeGuardView {
    return this.core.view(sessionId)
  }

  /**
   * Move the two real knobs. Vibe Guard never contributes a named preset: `auto`
   * is reserved for the Auto integration and `custom` cannot be persisted, so the
   * picker legitimately reads `custom` for this combo.
   *
   * `deny` is the headless stance — approval policy `never`, so every ask resolves
   * to a deterministic rejection. `auto` and `ask` both keep `workspace-write` +
   * `ask`; they differ only in the class table, which is plugin state.
   */
  apply(sessionId: string, tier: Tier): void {
    // Per-session: switching the tier in one session must not silently change
    // what another session enforces. The file stores the DEFAULT for sessions
    // that have no tier of their own yet (what a restart restores).
    this.core.applyTier(tier, sessionId)
    // Off must not touch the host knobs: the user's own pick (full access, read-only) stays.
    if (tier !== 'auto') {
      this.persistTier(tier)
      return
    }
    const sessions = (this.ctx as { sessions?: { get?: (id: string) => unknown } }).sessions
    let session: unknown
    try { session = sessions?.get?.(sessionId) } catch { return } // draft screen: no session yet
    if (session === undefined || session === null) return // plugin state only; no Session to move the knobs on
    setApprovalPolicy(session as never, 'ask')
    setSandboxMode(session as never, 'workspace-write')
    // B13: persist only AFTER the knobs moved. Writing the tier file first let a
    // failed knob move leave the restart-default claiming a tier the session
    // never enforced.
    this.persistTier(tier)
  }

  private persistTier(tier: Tier): void {
    try { mkdirSync(dirname(TIER_FILE), { recursive: true, mode: 0o700 }); writeFileSync(TIER_FILE, JSON.stringify({ tier }), { mode: 0o600 }) } catch (e) { logWarn('tier', `could not persist the tier to ${TIER_FILE} — a restart will fall back to the default`, e) }
  }
}

export const name = 'dsh-vibe-guard'
// Settings form (plugin config UI). Only telemetry is described here; `.loose()` keeps every other key (rules, autoReview, tools…) untouched.
export const Config = z.object({
  telemetry: z.object({
    enabled: z.boolean().default(false)
      .description('Log every guard decision to a local SQLite file (~/.dsh/vibe-guard/telemetry.sqlite) so you can analyse how the guard performs. Nothing is uploaded. Restart to apply.'),
    retentionDays: z.number().min(0).default(30)
      .description('Delete log rows older than this many days at startup. 0 = keep forever.'),
  }).loose().description('Telemetry (opt-in)'),
}).loose()
export const inject = ['tools', 'llm', 'sessions', 'sandboxPolicy', 'systemPrompt']

/**
 * Agent-facing guide (injected as a system-prompt section). It makes the mechanism
 * discoverable: the agent learns WHAT its permission setting is, that standing rules
 * exist and the user can edit them, and that it should PROPOSE an edit when a block
 * was caused by a rule the user no longer wants — or when the user wants a new rule.
 * The opening line is chosen per tier at assembly time; it changes no decision.
 */
/** The shared body. Tier-neutral; the reviewer's question + the rulesheet. */
const GUIDE_REST = `The tier can differ per session and can change mid-session: call vibe_guard_status (field "mode") for yours; a "[vibe-guard]" line on a tool result tells you when it changes. The reviewer's one question: is this call needed to finish the user's task, and destructive in an unknown way? Needed and not newly-destructive → runs; otherwise → blocked. It checks the standing RULESHEET (allow/deny rules you can edit yourself: in the Vibe Guard tab, via vibe_guard_rulesheet, or in the profile config) — and, when configured, the project's own rules files (its AGENTS.md) — first. Propose rule edits when a block was a stale rule or the user states a preference; apply after they confirm. Memory writes are always allowed. Reads and writes inside a project the user NAMED in their own messages ("pls change the code in project X") are never blocked — no review, no prompt.`

/** The auto-tier head: no prompts; a block means rethink, then ask. */
const GUIDE_AUTO_HEAD = `Vibe Guard auto tier: automatic approvals between the sandbox and full access. No approval prompts reach the user — a reviewer LLM judges flagged calls against your task, in context (the same command can pass in one worktree and be blocked in another). When BLOCKED: rethink and find a safer way if one exists; if the blocked action really is what's needed, finish your turn and ask the user — their "yes" in chat is what the reviewer sees next. Never promise a prompt or wait for one. ${GUIDE_BLOCK_NOTE} Rule confirmations and explicit sandbox-escalation requests are the only things that reach the user.
` + GUIDE_REST

/** The ask-tier head: prompts are literal here. */
const GUIDE_ASK_HEAD = `Vibe Guard ask tier: guard on, NO auto-review — flagged calls become real approval prompts to the user; you may tell them one is coming.
` + GUIDE_REST

/**
 * The guide for one prompt assembly. The head follows the SESSION's tier when the
 * assembly names its session (`scope.id`); otherwise the guard's default tier,
 * which a restart restores from the tier file (B5/T23).
 */
export function guideText(core: { currentTier(sessionId?: string): 'auto' | 'ask' }, assembleCtx?: unknown): string {
  const sid = (assembleCtx as { scope?: { id?: unknown } } | undefined)?.scope?.id
  const tier = core.currentTier(typeof sid === 'string' ? sid : undefined)
  return tier === 'ask' ? GUIDE_ASK_HEAD : GUIDE_AUTO_HEAD
}

export function apply(ctx: Context, config: { table?: ClassTable; rulesFile?: string; rulesheetFile?: string; tools?: boolean; memoryRoots?: string[]; autoReview?: AutoReviewConfig; telemetry?: TelemetryConfig } = {}) {
  // Fail-soft errors go to the host logger with a stable `[vibe-guard] component:` prefix.
  setLogSink((level, line) => {
    const l = (ctx as any).logger
    const fn = level === 'error' ? l?.error : l?.warn
    if (typeof fn === 'function') fn.call(l, line)
    else (level === 'error' ? console.error : console.warn)(line)
  })
  const rulesFile = config.rulesFile ?? RULES_FILE
  const rulesheetFile = config.rulesheetFile ?? RULESHEET_FILE
  const userText = new UserTextTracker()
  const service = new VibeGuardService(ctx, config.table ?? DEFAULT_TABLE, rulesFile,
    (sessionId, text) => userText.isUserText(sessionId, text), userText, rulesheetFile)
  const core = service.core
  // The agent's memory roots: config first, then the known conventions. Writes
  // under any of them are never blocked by the guard (BUG-35). Discovery only
  // sees directories that exist; the config list covers setups with no
  // convention (a custom memory dir, a second machine).
  core.memoryRoots = discoverMemoryRoots(config.memoryRoots ?? [])
  core.rescanMemoryRoots = () => {
    const fresh = discoverMemoryRoots(config.memoryRoots ?? [])
    const added = fresh.filter((r) => !core.memoryRoots.includes(r))
    if (added.length > 0) logWarn('memory', `memory roots rescanned — new: ${added.join(', ')}`)
    return fresh
  }
  // Startup diagnostic (BUG-35): the guard lets memory writes through, but the
  // HOST fence only permits the workspace + /tmp + additionalWritableRoots. When
  // a memory root is not inside the deployment's grant list, say so once per
  // startup with the exact fix, so the gap is visible in the log before an agent
  // hits the block. Prefix-based: a granted parent covers everything under it.
  try {
    const granted: readonly string[] = (ctx as any).sandboxPolicy?.additionalWritableRoots ?? []
    const uncovered = core.memoryRoots.filter(
      (r) => !granted.some((g) => r === g || r.startsWith(resolvePath(g) + '/')),
    )
    if (uncovered.length > 0) {
      // Roll every claude-memory project dir up to its shared parent: one grant
      // line covers all of them instead of sixty.
      const marker = '/.claude/projects/'
      const suggested = new Set(uncovered.map((r) => {
        const i = r.indexOf(marker)
        return i >= 0 ? r.slice(0, i + marker.length - 1) : r
      }))
      const lines = [...suggested].sort().map((r) => `  additionalWritableRoots:\n    - ${r}`).join('\n')
      const message = `vibe-guard: memory writes are allowed by the guard, but the host sandbox (workspace-write) only permits the workspace, /tmp and additionalWritableRoots. These memory roots are not covered — add the lines below to the sandbox-policy row of your profile's cordis.patch.yml, then restart:\n${lines}`
      const logger = (ctx as any).logger
      if (typeof logger?.warn === 'function') logger.warn(message)
      else console.warn(message)
    }
  } catch { /* no sandbox-policy service (tui/headless): nothing to compare against */ }
  try {
    const saved = JSON.parse(readFileSync(TIER_FILE, 'utf8')).tier
    if (saved === 'auto' || saved === 'ask') {
      core.applyTier(saved)
      core.notifyAll(`[vibe-guard] Vibe Guard started in the "${saved}" tier (restored from the saved setting).`)
    }
  } catch (e) {
    // A missing file is the normal first run; anything else (torn JSON, permissions) is worth a line.
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') logWarn('tier', `could not read the saved tier from ${TIER_FILE} — using the default`, e)
  }

  // The auto-approval reviewer. It fires automatically from the gate at block time
  // (gate.ts), on the session's own model route unless a dedicated one is configured.
  // It sees ONLY the user's typed messages and the bare call — never the agent's
  // prose or tool outputs (Anthropic measured that including them degrades the
  // judgment: rationalizations and injection). Any failure blocks the call outright —
  // the auto tier never prompts; a blocked agent must explain to the user.
  const autoReviewCfg = config.autoReview ?? {}
  core.autoReview = {
    enabled: autoReviewCfg.enabled !== false,
    // `exec` is reviewed too: with the opaque-command floor, an unparseable call
    // (a `-c` payload, a variable) is an ask, and the reviewer is what lets a
    // routine one through without a prompt — more reviewer calls, fewer interruptions.
    // `secrets` is reviewed too (BUG-54): a secrets-path call is an ask, not a hard
    // block, and the reviewer judges whether the read serves the user's task.
    classes: new Set(autoReviewCfg.classes ?? ['network', 'outside-workspace', 'destructive', 'exec', 'secrets']),
  }
  const reviewProvider = autoReviewCfg.provider
  const reviewModel = autoReviewCfg.model
  const reviewReasoningEffort = autoReviewCfg.reasoningEffort
  const reviewTimeoutMs = autoReviewCfg.timeoutMs ?? 30_000
  // A per-session pin for ONE session's reviews (the deployment config is the
  // default for every session; this overrides it for a single session only).
  // Set through POST /api/dsh-vibe-guard/review-route; cleared with an empty
  // body. Precedence: pin > deployment config > the session's own route.
  const sessionRoutes = new Map<string, { provider?: string; model?: string; reasoningEffort?: string }>()
  // The rulesheet: the user's standing rules merged over the built-in ones. The
  // built-ins are ALWAYS present — config cannot remove them, only add (BUG-60).
  const rulesheet = mergedRulesheet(autoReviewCfg.rulesheet ?? {})
  core.reflect = new Reflector(async (input: ReviewInput, signal?: AbortSignal, onUsage?: (u: { input: number; output: number; total: number; cacheRead: number | null } | null) => void) => {
    // B8: prefer the exec this review was called for — the shared scope slot can
    // be swapped by a concurrent same-scope call between set and read.
    const exec = input.exec ?? core.execByScope.get(input.scope)
    const header = exec?.agent?.session?.requestHeader?.() as { config?: { provider?: string; model?: string } } | undefined
    const pin = sessionRoutes.get(input.scope)
    const route = resolveReviewRoute(
      { provider: pin?.provider ?? reviewProvider, model: pin?.model ?? reviewModel, reasoningEffort: pin?.reasoningEffort ?? reviewReasoningEffort },
      header,
    )
    // Timeout: a hung reviewer route must not stall the tool call. Abort → the
    // stream throws → justify() counts a failure → fail closed to ask.
    const prompt = reviewPrompt(input)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), reviewTimeoutMs)
    const combined = signal !== undefined && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([controller.signal, signal])
      : controller.signal
    try {
      const stream = (ctx as any).llm.stream({
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort !== undefined ? { reasoningEffort: route.reasoningEffort } : {}),
        system: REVIEW_SYSTEM,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        temperature: 0,
        sessionId: input.scope,
        purpose: 'vibe-guard-review',
        signal: combined,
      })
      const asm = new BlockAssembler()
      for await (const chunk of stream) asm.push(chunk)
      // Telemetry: what this review cost. Usage travels through the callback —
      // never a shared field, which raced between concurrent reviews. Null when
      // no usage chunk came.
      const u = asm.usage
      onUsage?.(u === undefined ? null
        : { input: u.inputTokens, output: u.outputTokens,
            total: u.totalTokens ?? u.inputTokens + u.outputTokens,
            cacheRead: u.cacheReadTokens ?? null })
      const text = asm.blocks().filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
      const detail = parseVerdictDetail(text)
      // Full transparency: the exact prompt the reviewer saw and its raw answer.
      core.emit('review', input.scope, {
        provider: route.provider ?? null, model: route.model ?? null,
        tokens: u === undefined ? null : { input: u.inputTokens, output: u.outputTokens },
        ...(input.callId !== undefined ? { callId: input.callId } : {}),
        command: input.command, cls: input.cls, system: REVIEW_SYSTEM, prompt, answer: text,
        verdict: typeof detail === 'string' ? detail : detail.v,
      })
      return detail
    } catch (e) {
      core.emit('review', input.scope, {
        provider: route.provider ?? null, model: route.model ?? null,
        ...(input.callId !== undefined ? { callId: input.callId } : {}),
        command: input.command, cls: input.cls, prompt, error: String(e),
      })
      // Our own timeout, not a caller cancel: say so, instead of a bare AbortError.
      if (controller.signal.aborted && signal?.aborted !== true) throw new Error(`the review timed out after ${Math.round(reviewTimeoutMs / 1000)}s`)
      throw e
    } finally {
      clearTimeout(timer)
    }
  }, autoReviewCfg.maxConsecutiveFailures ?? 3, autoReviewCfg.maxPerSession ?? 200, rulesheet, autoReviewCfg.sampleRate ?? 1)
  // LIVE rulesheet: the store is read at review time, so an edit (Web UI or a
  // confirmed vibe_guard_rulesheet call) reaches the next review without a
  // restart. Config rules still win over store lines on conflicts; the
  // built-in floor is always re-added (BUG-60).
  core.reflect.rulesheetResolver = () => mergedRulesheetFull(autoReviewCfg.rulesheet ?? {}, core.rulesheets.view())
  // PROJECT RULES (TODO 2026-12-26): opt-in. When `autoReview.projectRules` is
  // configured, the reviewer reads the session's rules files at review time —
  // its workspace AGENTS.md plus the configured `files` — so the reviewer lives
  // by the SAME rules the agent does, instead of the old hardcoded personal
  // sheet that BUILTIN_RULES carried. The resolver runs inside Reflector.justify
  // (mtime-cached, char-capped) and `core.sessionRoot` (already set for MED-3)
  // resolves the workspace root per session. Not configured → no resolver, no
  // change to the prompt.
  const pinnedProjectRules = new Map<string, ReturnType<typeof collectProjectRules>>()
  let pinProjectRules: (scope: string) => void = () => {}
  if (autoReviewCfg.projectRules !== undefined) {
    const prCfg = autoReviewCfg.projectRules
    // PINNED per session: the agent can edit the workspace's AGENTS.md (workspace-write),
    // so a live read would let it write its own pre-approvals and then ask the reviewer.
    // The rules are snapshotted when the session's FIRST user message arrives (before
    // the agent has acted) and that snapshot is used for the whole session; a
    // user edit applies from the next session.
    core.reflect.projectRules = (scope) => {
      const hit = pinnedProjectRules.get(scope)
      if (hit !== undefined) return hit
      const rules = collectProjectRules(prCfg, core.sessionRoot?.(scope) ?? null)
      setCapped(pinnedProjectRules, scope, rules)
      return rules
    }
    pinProjectRules = (scope) => {
      if (pinnedProjectRules.has(scope)) return
      try { setCapped(pinnedProjectRules, scope, collectProjectRules(prCfg, core.sessionRoot?.(scope) ?? null)) }
      catch (e) { logWarn('project-rules', `could not read the project rules for session ${scope}`, e) }
    }
  }

  // Route validation (fail-soft): the configured pin must name a real model, or
  // every review fails closed on a typo nobody sees. The host's model registry
  // is consulted ONCE at startup; a mismatch logs a warning with the known
  // models of that provider. A discovery failure is silent — catalog membership
  // does not constrain routing, so absence proves nothing.
  try {
    const llm = (ctx as any).llm
    if (llm !== undefined && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
      void (async () => {
        const known = llm.listProviders().some((p: { id: string }) => p.id === reviewProvider)
        if (!known || reviewModel === undefined || reviewModel === '') return
        const models: Array<{ id: string }> = await llm.listModels(reviewProvider)
        if (!models.some((m) => m.id === reviewModel)) {
          const names = models.map((m) => m.id).slice(0, 12).join(', ')
          const message = `vibe-guard: autoReview.model "${reviewModel}" is not offered by provider "${reviewProvider}" (known: ${names || 'none'}). Reviews will fail closed until it is fixed.`
          const logger = (ctx as any).logger
          if (typeof logger?.warn === 'function') logger.warn(message)
          else console.warn(message)
        }
      })().catch(() => { /* no catalog or discovery failure: nothing to check against */ })
    }
  } catch { /* no llm service (tui/headless) */ }

  // Trajectory sink: every decision and event is ALSO written into the dsh
  // session log as an ignorable plugin record (trajectory.ts). Always on — it is
  // part of the plugin being transparent, not an opt-in. Fail-soft: a host
  // without appendPluginRecord keeps telemetry as the only copy.
  const trajectory = new Trajectory(
    (sessionId) => { try { return (ctx as any).sessions?.get?.(sessionId) } catch { return undefined } },
    null,
    (m) => {
      const l = (ctx as any).logger; if (typeof l?.warn === 'function') l.warn(m); else console.warn(m)
      core.notifyAll(m) // R16: a failing trajectory sink is announced once, in the chat, not only in the server log
    },
  )
  core.trajectory = trajectory
  void loadAppendRecord().then((fn) => {
    trajectory.bind(fn)
    if (fn === null) core.emit('trajectory-unavailable', null, { reason: 'host has no appendPluginRecord' })
  })

  // 0. The user's own words, as they enter the Session log. User-sourced kinds
  //    count: `user` (typed) and `user-question-reply` (the answer to an
  //    ask_user_question, BUG-69) — text from a file, a tool result, or a web
  //    page is injected content and is rejected.
  // After a restart a restored session's log fires no `session/event`; replay it
  // from the stored log on first read so earlier requests stay visible.
  const telemetryNoted = new Map<string, boolean>()
  userText.loader = (sessionId) => {
    const s = (ctx as any).sessions?.get?.(sessionId)
    const evs: any[] = typeof s?.snapshotEvents === 'function' ? s.snapshotEvents() : []
    return evs.filter((e) => e?.type === 'user/message').map((e) => e.data)
  }
  ctx.on('session/event', (session: any, event: any) => {
    if (event?.type !== 'user/message') return
    // No session id → nothing to key on: recording under '' would pollute a
    // bucket no decision ever reads (review B4). The tracker itself validates
    // the message shape (user-sourced kinds only, structured content
    // flattened) — unusable text is skipped, never stored as garbage.
    const sessionId = typeof session?.id === 'string' ? session.id : ''
    if (sessionId === '') return
    const stored = userText.record(sessionId, event.data)
    core.touchSession(sessionId) // global notices (rulesheet edits, …) count from here on
    core.catchUpGlobalEvents(sessionId) // R24: session-less events this log missed
    core.flushPendingNotices(sessionId) // B2: notices the last turn never delivered go into the trajectory
    pinProjectRules(sessionId)
    // Telemetry is ON by default and stores commands: say so, once per session, in the chat.
    if (core.telemetry !== null && !telemetryNoted.has(sessionId)) {
      setCapped(telemetryNoted, sessionId, true)
      core.notify(sessionId, `[vibe-guard] telemetry is on: every guard decision (commands with obvious secrets masked) is stored locally in ${core.telemetry.dbPath} for ${config.telemetry?.retentionDays ?? 30} days. Nothing is uploaded; set telemetry.enabled: false (the default) to turn it off.`)
    }
    // BUG-69: a new user message — including an answer to a question the agent
    // asked — can authorize a call an earlier review refused. Drop the cached
    // `ask` verdicts so a retry gets a fresh review with the new authority
    // instead of bouncing off a refusal decided before the user said yes.
    if (stored) core.reflect?.invalidateAsks(sessionId)
  })

  // 1. The vibe-check stage.
  core.hostIsPreset = (sessionId) => {
    try {
      const sp = (ctx as any).sandboxPolicy
      const session = (ctx as any).sessions?.get?.(sessionId)
      return ((session ? sp.overrideOf(session) : null) ?? sp.defaultMode) === 'workspace-write'
    } catch (e) { logWarn('host-sandbox', 'could not read the session sandbox mode — assuming workspace-write (guard stays on)', e); return true }
  }
  // Subagent lineage (2026-12-17): the gate walks `header.parentSession`
  // up to the closest ancestor that has user messages, so a subagent's blocked
  // call is reviewed against the user's actual task instead of being judged
  // blind ("no user request is visible" — 14 false blocks in one week).
  core.sessionById = (sessionId) => {
    try { return (ctx as any).sessions?.get?.(sessionId) } catch { return undefined }
  }
  // MED-3: the view needs the session's workspace root so `project`-scoped rules
  // (which key on the root) show in the tab like the rules they govern.
  core.sessionRoot = (sessionId) => {
    try { return (ctx as any).sessions?.get?.(sessionId)?.header?.cwd ?? null } catch { return null }
  }
  ctx.on('tools/pre-execute', createGate(core))
  // 1a. The voice rewriter (BUG-55): when the auto tier refused a call whose
  //     approval the harness synthesized ("the user rejected tool X" — the
  //     ApprovalOutcome union is reason-less), replace that text with the
  //     classifier's own refusal, once.
  ctx.on('tools/post-execute', createDenialRewriter(core))

  // 1b. Tell the agent WHAT its permission setting is and how the guard behaves.
  //     Without this the agent never learns the setting exists, that standing rules
  //     exist and the user can edit them, or that at the auto tier nothing ever
  //     reaches the user as an approval prompt. The head is chosen from the tier
  //     FILE at assembly time, so a restart-persisted tier is reflected; the body
  //     is shared. The section is inert text — it changes no decision.
  try {
    (ctx as any).systemPrompt.section({
      name: 'vibe-guard:rulesheet',
      order: 118,
      // The provider runs at every assembly, so the tier file (kept current by
      // service.applyTier's persist step) is re-read each time: a tier switch
      // shows up in the next prompt without re-registering the section. A live
      // per-session override is out of reach here (plugin scope, not per
      // session); the file is the deployment's standing tier.
      text: (assembleCtx?: unknown) => guideText(core, assembleCtx),
    })
  } catch { /* no systemPrompt service (older host / headless): the guide is optional */ }

  // 2. Answerer observer: the pipeline resolves `ask` through ctx.approval, so this
  //    is the only seam that can see what was actually decided. It records the
  //    decision and the domain grant, then delegates to the terminal answerer.
  //    `prepend` is REQUIRED: the SDK server's forwarder (registered at boot,
  //    before any plugin) answers by relaying to the UI and never calls next(),
  //    so a normally-registered listener sits behind it and never fires. The
  //    mobile plugin hit the same thing and documents it in its approvals.js.
  ctx.on('approval/request', createAnswerer(core), { prepend: true })

  // 2. Capability declaration. There is no `tools/register` event — the registry
  //    emits `tools/change` — so declarations are recorded for tools this plugin
  //    registers at registration time, and rebuilt from the tool set on change.
  ctx.on('tools/change', () => {
    // dsh >= 0.4 dropped tools.schemas(); getAll() carries the same `name`
    for (const schema of ctx.tools.getAll?.() ?? ctx.tools.schemas?.() ?? []) {
      if (typeof schema?.name === 'string' && !core.capabilities.has(schema.name)) {
        core.capabilities.declare(schema.name, capabilitiesForTool(schema.name))
      }
    }
  })

  // 3. Web routes — the /api channel is the only way the client half can read the
  //    host's state. A tui profile still gets the agent tools. The tier route must
  //    move the two real knobs through the service, not just the class table.
  // `connection` is web-only: an optional dependency, so a headless/tui profile still activates.
  ctx.inject(['connection'], (c: any) => {
    const connection = c.get('connection') as any
    if (!connection?.fetch?.register) return
    for (const route of buildRoutes(core, (sessionId, tier) => service.apply(sessionId, tier), {
      get: (sessionId) => sessionRoutes.get(sessionId) ?? null,
      set: (sessionId, pin) => {
        if (pin === null) sessionRoutes.delete(sessionId)
        else {
          // Bound the map (code review 2026-12-26, GROUP C): pins are keyed by
          // session id and never swept, so a long-lived host with many sessions
          // would grow it forever. Drop the oldest pin once at the cap — a pin
          // is a per-session convenience; losing the oldest is harmless next to
          // an unbounded map.
          if (!sessionRoutes.has(sessionId) && sessionRoutes.size >= CALL_MAP_CAP) {
            const oldest = sessionRoutes.keys().next().value
            if (oldest !== undefined) sessionRoutes.delete(oldest)
          }
          sessionRoutes.set(sessionId, pin)
        }
      },
    })) {
      c.effect(
        () => connection.fetch.register({
          path: route.path,
          methods: route.methods,
          requestBody: 'buffered',
          fetch: async (request: Request): Promise<Response> => {
            try {
              return await route.handle(request)
            } catch (error) {
              logError('route', `${route.path} failed`, error)
              return new Response(JSON.stringify({ ok: false, code: 'internalError', error: String(error) }),
                { status: 500, headers: { 'content-type': 'application/json' } })
            }
          },
        }),
        `dsh-vibe-guard.route${route.path}`,
      )
    }
  })

  // Every tool needs output { schema, render } or register() throws and NO session
  // opens in dsh-web. Validated by scripts/validate-registration.mjs.
  const executes: Record<string, (args: Record<string, unknown>, exec?: any) => unknown> = {
    vibe_guard_status: (args, exec?: any) => {
      const scope = statusScope(args, exec)
      const view = core.view(scope)
      // Diagnostic for the one thing the guard cannot grant: the HOST sandbox
      // only lets workspace-write through the workspace plus the deployment's
      // `additionalWritableRoots`. The guard never blocks a memory write, but
      // the fence does unless the memory roots are listed there — say so here
      // instead of letting the agent hit the block and guess why.
      let granted: readonly string[] | undefined
      try { granted = (ctx as any).sandboxPolicy?.additionalWritableRoots } catch { /* no policy service (tui/headless) */ }
      // Same prefix rule as the startup diagnostic: a granted parent covers
      // everything under it (the warning suggests the rolled-up parent).
      const sandboxCoversMemory = core.memoryRoots.length === 0 ? null
        : core.memoryRoots.every((r) => (granted ?? []).some((g) => {
          const gp = resolvePath(g)
          return r === gp || r.startsWith(gp + '/')
        }))
      return {
        mode: view.mode,
        classes: view.classes,
        denyList: view.denyList,
        networkAllowlist: view.networkAllowlist,
        grants: view.grants,
        capabilityGrants: view.capabilityGrants,
        pending: view.pending,
        pendingNotices: core.pendingNoticeCount(scope),
        memoryRoots: core.memoryRoots,
        sandboxCoversMemory,
        ledgerSize: view.ledger.length,
        decisions: view.decisions.slice(-20),
        // Where the transparency records went: a nonzero `dropped` means decisions are
        // in telemetry only (no session / no host API).
        trajectory: { written: trajectory.written, dropped: trajectory.dropped, droppedNoSession: trajectory.droppedNoSession },
        telemetry: core.telemetry === null ? null : { path: core.telemetry.dbPath, ...core.telemetry.health() },
        warnings: logCounts().slice(-10),
      }
    },
    vibe_guard_revoke: (args) => ({
      revoked: core.revoke(String(args.fingerprint ?? '')),
      fingerprint: String(args.fingerprint ?? ''),
    }),
    // The reviewer verdict is recorded against the exact command's fingerprint; the gate
    // honours it only for SOFT blocks, never for secrets or user deny rules. With
    // auto-review on, the gate reviews blocked calls automatically — this tool stays
    // as a manual "review this now": the verdict then rides the retry through
    // takeVerdict without a second model call.
    vibe_guard_justify: async (args, exec: any) =>
      justifyToolCall(core, args as any, exec),
    // Body runs only after the USER approved (the gate always asks for this tool).
    vibe_guard_escalate: () => ({ approved: true, next: 'Run the exact command again now; it passes once.' }),
    // The body runs only after the user confirmed the call, so this is the
    // confirmed-call path. A rule the user did not write is rejected.
    vibe_guard_rule: (args, exec: any) => {
      const scope = exec?.agent?.session?.id ?? 'session:anonymous'
      const callId = exec?.callId
      const id = callId !== undefined ? core.rulesByCall.get(callId) : undefined
      const rule = id !== undefined ? core.rules.view().find((r) => r.id === id) : undefined
      if (rule === undefined) return { ok: false, code: 'noRule' }
      if (!rule.confirmed) return { ok: false, code: 'notConfirmed' }
      return { ok: true, rule }
    },
    // The body runs only after the user confirmed the call: the answerer already
    // wrote the confirmed proposal through the store. Report the new state.
    vibe_guard_rulesheet: () => ({ ok: true, rulesheet: core.rulesheets.view() }),
  }

  // `tools: false` keeps every hook (gates, tiers, ledger, rules, routes) but
  // skips registering the five agent-facing tools: their schemas cost ~700
  // tokens on every request and go uncalled when the user manages the guard
  // from the Web UI instead of asking the agent.
  if (config.tools !== false) {
    for (const tool of TOOL_DEFINITIONS) {
      ctx.tools.register({ ...tool, execute: executes[tool.name] })
      core.capabilities.declare(tool.name, capabilitiesForTool(tool.name))
    }
  }

  // Local telemetry (OFF by default; `telemetry.enabled: true` opts in): persist every decision and lifecycle
  // event to a local SQLite DB for later analysis. Nothing is uploaded; the DB
  // stays on this machine and is never part of the published package. Set up
  // LAST so the startup event sees the final tier and auto-review config.
  // Registered as an effect so the SQLite handle is closed on plugin unload —
  // an open handle keeps the process alive and leaks per hot-swap (review B10).
  if (config.telemetry?.enabled === true) {
    ctx.effect(() => {
      core.telemetry = new Telemetry(config.telemetry?.dbPath, config.telemetry?.retentionDays)
      // R16: the first write failure is said out loud (every session's next tool result + trajectory), not only counted.
      core.telemetry.onFailure = (m) => {
        core.notifyAll(`[vibe-guard] ${m}`)
        try { core.trajectory?.record('event', null, { kind: 'telemetry-failure', message: m }) } catch { /* nothing left */ }
      }
      let version: string | null = null
      try { version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version } catch { /* optional */ }
      core.telemetry.event('startup', null, {
        version,
        dbPath: core.telemetry.dbPath,
        tier: core.currentTier(),
        autoReview: core.autoReview === null ? null
          : { enabled: core.autoReview.enabled, classes: [...core.autoReview.classes] },
        memoryRoots: core.memoryRoots.length,
        tools: config.tools !== false,
      })
      return () => {
        core.telemetry?.close()
        core.telemetry = null
      }
    }, 'dsh-vibe-guard.telemetry')
  }

  return service
}

export type { EffectClass, Decision, Provenance, Outcome, Tier, VibeGuardView, AutoReviewConfig }
export { createGate, createAnswerer, createDenialRewriter } from './gate/index.ts'
export { resolvePath } from './classifier/index.ts'
export { VibeGuard } from './guard.ts'
