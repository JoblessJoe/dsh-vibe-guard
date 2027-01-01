/**
 * The policy core. Plain classes, no cordis dependency — the plugin entry
 * (src/index.ts) is the only file that touches the harness runtime, so the
 * decision path can be driven against the real tools pipeline in tests.
 *
 * @module dsh-vibe-guard/guard
 */

import { Policy, DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { TrustLedger, type Outcome, type Provenance } from './ledger.ts'
import { NetworkGate } from './network.ts'
import type { Reflector } from './reflect/index.ts'
import { CapabilityRegistry, type Capability } from './capabilities.ts'
import { SECRET_PREFIXES, type ClassifiedCall } from './classifier/index.ts'
import { isMemoryPath } from './memory.ts'
import { Audit, type Decision } from './audit.ts'
import { RuleStore, type Rule } from './rules.ts'
import { RulesheetStore } from './rulesheet-store.ts'
import type { UserTextTracker } from './user-text.ts'
import type { Trajectory } from './trajectory.ts'
import { CALL_MAP_CAP, setCapped } from './consts.ts'
import { logWarn } from './log.ts'
import { createHash } from 'node:crypto'

/** One `ungated` record per (session, tool) per this long (R15). */
const UNGATED_EVERY_MS = 10_000

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

/**
 * The scope the status tool reads. The audit is keyed by the real Session id, so
 * defaulting to 'current' made the decision log read as empty for every call — the
 * tool can read its own execution context instead of hoping the agent passes its id.
 */
export function statusScope(args: Record<string, unknown>, exec?: { agent?: { session?: { id?: string } } }): string {
  return typeof args.session === 'string' ? args.session : (exec?.agent?.session?.id ?? 'current')
}

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  /** The secrets paths (classified `secrets`, routed to the reviewer), not the word "secrets". */
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  capabilityGrants: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; grantedAt: number; expiresAt: number | null; source: 'user' | 'approval' }>
  pending: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; at: number }>
  /** User rules: confirmed ones are authority, proposed ones are only a request. */
  rules: Rule[]
  /** The user's editable rulesheet sections (stored free-text lines). */
  rulesheet: { allow: string[]; deny: string[]; environment: string[] }
  ledger: Array<{ id: string; at: number; tool: string; command: string; fingerprint: string; outcome: Outcome; reason: string; provenance: string }>
  decisions: Array<{ id: string; at: number; session: string; tool: string; command: string; fingerprint: string; cls: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}

/** Default capability declaration per tool family. */
export function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  return [{ kind: 'read', target: null }]
}

export class VibeGuard {
  readonly ledger = new TrustLedger()
  readonly network = new NetworkGate()
  readonly capabilities = new CapabilityRegistry()
  readonly audit = new Audit()
  /**
   * Local telemetry sink (telemetry.ts). Null = off (default). When set, every
   * audit decision and lifecycle event is persisted to a local SQLite DB for
   * later analysis. Fail-safe: a broken sink never affects decisions.
   */
  telemetry: import('./tools/telemetry.ts').Telemetry | null = null
  /**
   * Trajectory sink (trajectory.ts): the same decisions and events written into
   * the dsh session log as ignorable plugin records. Null = off (tests, hosts
   * without the API). Never affects a decision.
   */
  trajectory: Trajectory | null = null
  /**
   * sessionId → one-line notices the agent AND user must see on the next tool
   * result of that session (out-of-band changes: tier, rulesheet, grants, …).
   * Drained by the post-execute rewriter. Capped per session and overall.
   */
  readonly notices = new Map<string, string[]>()
  /**
   * callId → what the gate knows about the call that a decision row cannot carry on its own:
   * the harness tool it really was (`apply_patch` → `write`) and every path it touches (R13).
   * Merged into the row by the audit sink, so every site that records a decision gets it.
   */
  readonly callMeta = new Map<string, { aliasOf?: string; paths?: string[] }>()
  /** `scope\0tool` → last "ungated" record time + calls skipped since (R15 rate limit). */
  private readonly ungatedSeen = new Map<string, { at: number; suppressed: number }>()
  /** Sessions already told the guard is inert for them (once each). */
  readonly inertNoted = new Set<string>()
  /** Sessions already told their reviewer backstop tripped (once each). */
  readonly backstopNoted = new Set<string>()

  /**
   * ONE emit for every lifecycle/state event: telemetry row + trajectory record.
   * Both sinks are fail-safe. `notice` additionally queues a visible line for the
   * session's next tool result (use for changes the agent must know about).
   */
  emit(kind: string, scope: string | null, detail: Record<string, unknown> = {}, notice?: string): void {
    try { this.telemetry?.event(kind, scope, detail) } catch (e) { logWarn('telemetry', `event "${kind}" failed`, e) }
    try {
      if (scope === null || scope === '' || scope === 'current') {
        // Session-less (UI rulesheet edit, startup, a tier pick before a session exists):
        // no single session log owns it, so write it into the most recent sessions that
        // are listening for global notices — otherwise it exists in telemetry only.
        // Every other listening session gets it at its next user message (catchUpGlobalEvents, R24).
        const id = ++this.globalEventSeq
        this.globalEvents.push({ id, at: Date.now(), kind, detail })
        if (this.globalEvents.length > 50) this.globalEvents.shift()
        const targets = [...this.seenGlobal.keys()].slice(-20)
        if (targets.length === 0) this.trajectory?.record('event', null, { kind, ...detail, global: true })
        for (const t of targets) { this.trajectory?.record('event', t, { kind, ...detail, global: true }); this.eventSeen.set(t, id) }
      } else this.trajectory?.record('event', scope, { kind, ...detail })
    } catch (e) { logWarn('trajectory', `event "${kind}" failed`, e) }
    if (notice !== undefined && scope !== null && scope !== '' && scope !== 'current') this.notify(scope, notice)
  }

  /** Queue one visible line for a session's next tool result. */
  notify(scope: string, text: string): void {
    const list = this.notices.get(scope) ?? []
    if (list.length >= 20) list.shift()
    list.push(text)
    if (!this.notices.has(scope) && this.notices.size >= CALL_MAP_CAP) {
      const oldest = this.notices.keys().next()
      if (!oldest.done) this.notices.delete(oldest.value)
    }
    this.notices.set(scope, list)
  }

  /** Notices queued for a session (own + global it has not seen) that no tool result has carried yet. */
  pendingNoticeCount(scope: string): number {
    const seen = this.seenGlobal.get(scope)
    const fresh = seen === undefined ? 0 : this.globalNotices.filter((n) => n.id > seen).length
    return (this.notices.get(scope)?.length ?? 0) + fresh
  }

  /** Last undelivered set recorded per session, so an unchanged queue is logged once. */
  private flushedKey = new Map<string, string>()

  /**
   * A new user message arrived while notices are still waiting (the previous turn
   * made no tool call): write them into the trajectory as `notices-undelivered`
   * so the log shows what the chat has not shown yet. They stay queued — the next
   * tool result still carries them.
   */
  flushPendingNotices(scope: string): void {
    const seen = this.seenGlobal.get(scope)
    const texts = [...(this.notices.get(scope) ?? []), ...(seen === undefined ? [] : this.globalNotices.filter((n) => n.id > seen).map((n) => n.text))]
    if (texts.length === 0) return
    const key = texts.join('\n')
    if (this.flushedKey.get(scope) === key) return
    if (this.flushedKey.size >= CALL_MAP_CAP) {
      const oldest = this.flushedKey.keys().next()
      if (!oldest.done) this.flushedKey.delete(oldest.value)
    }
    this.flushedKey.set(scope, key)
    try { this.telemetry?.event('notices-undelivered', scope, { count: texts.length, notices: texts }) } catch (e) { logWarn('telemetry', 'notices-undelivered failed', e) }
    try { this.trajectory?.record('event', scope, { kind: 'notices-undelivered', count: texts.length, notices: texts }) } catch (e) { logWarn('trajectory', 'notices-undelivered failed', e) }
  }

  /** Recent session-less events + which of them each session's log already holds (R24). */
  private globalEvents: Array<{ id: number; at: number; kind: string; detail: Record<string, unknown> }> = []
  private globalEventSeq = 0
  private eventSeen = new Map<string, number>()

  /**
   * Write the session-less events this session's log missed (it was not among the 20 most
   * recent listeners when they fired) into its trajectory, marked `late`. A session only gets
   * events from after it started listening.
   */
  catchUpGlobalEvents(scope: string): void {
    const seen = this.eventSeen.get(scope)
    if (seen === undefined) return
    let last = seen
    for (const e of this.globalEvents) {
      if (e.id <= seen) continue
      try { this.trajectory?.record('event', scope, { kind: e.kind, ...e.detail, global: true, late: true, eventAt: e.at }) } catch (err) { logWarn('trajectory', `late event "${e.kind}" failed`, err) }
      last = e.id
    }
    this.eventSeen.set(scope, last)
  }

  /**
   * An ungated tool call (web_fetch, mcp__*, send_message, …): the guard does not decide these, but
   * the user must still be able to see that they ran (R15). One cheap `ungated` event per
   * (session, tool) per ~10 s — tool, args hash + size, a short summary — and the calls skipped in between are counted
   * in the next record. Events, not decision rows: they must not crowd the decision log.
   */
  observeUngated(scope: string, tool: string, args: unknown, now = Date.now()): void {
    try {
      const key = `${scope}\0${tool}`
      const prev = this.ungatedSeen.get(key)
      if (prev !== undefined && now - prev.at < UNGATED_EVERY_MS) { prev.suppressed++; return }
      if (this.ungatedSeen.size >= CALL_MAP_CAP) {
        const oldest = this.ungatedSeen.keys().next()
        if (!oldest.done) this.ungatedSeen.delete(oldest.value)
      }
      this.ungatedSeen.set(key, { at: now, suppressed: 0 })
      let json = ''
      try { json = JSON.stringify(args ?? null) ?? '' } catch { json = String(args) }
      const a = (args ?? {}) as Record<string, unknown>
      const pick = [a.url, a.query, a.command, a.path, a.name, a.text, a.prompt].find((v) => typeof v === 'string' && v !== '')
      this.emit('ungated', scope, {
        tool, argsHash: createHash('sha256').update(json.length > 1_000_000 ? json.slice(0, 1_000_000) : json).digest('hex').slice(0, 12),
        argsSize: json.length, summary: typeof pick === 'string' ? pick.slice(0, 200) : '',
        ...(prev !== undefined && prev.suppressed > 0 ? { suppressed: prev.suppressed } : {}),
      })
    } catch (e) { logWarn('guard', 'ungated observe failed', e) }
  }

  /** Notices every session must see once (rulesheet edit, default-tier change, …). */
  private globalNotices: Array<{ id: number; text: string }> = []
  private globalSeq = 0
  private seenGlobal = new Map<string, number>()

  /** Queue one line for EVERY session, shown on each session's next tool result. */
  notifyAll(text: string): void {
    this.globalNotices.push({ id: ++this.globalSeq, text })
    if (this.globalNotices.length > 50) this.globalNotices.shift()
  }

  /** A session starts listening for global notices from now on (called on its first user message). */
  touchSession(scope: string): void {
    if (this.seenGlobal.has(scope)) return
    if (this.seenGlobal.size >= CALL_MAP_CAP) {
      const oldest = this.seenGlobal.keys().next()
      if (!oldest.done) { this.seenGlobal.delete(oldest.value); this.eventSeen.delete(oldest.value) }
    }
    this.seenGlobal.set(scope, this.globalSeq)
    this.eventSeen.set(scope, this.globalEventSeq)
  }

  /** Drain this session's queue plus the global notices it has not seen (consumed once). */
  takeNotices(scope: string | undefined): string[] {
    if (scope === undefined) return []
    const own = this.notices.get(scope) ?? []
    this.notices.delete(scope)
    const seen = this.seenGlobal.get(scope) ?? this.globalSeq
    const fresh = this.globalNotices.filter((n) => n.id > seen).map((n) => n.text)
    if (this.seenGlobal.has(scope) || fresh.length > 0) this.seenGlobal.set(scope, this.globalSeq)
    return [...own, ...fresh]
  }
  /**
   * Token usage of the LAST reviewer call — REMOVED as shared state (it raced
   * between concurrent reviews). Usage now travels through the reviewer's
   * onUsage callback (see reflect.ts / gate.ts); the field is gone on purpose.
   */
  /** User rules. Only a confirmed call writes one; the store is the only writer. */
  readonly rules: RuleStore
  /**
   * The user's EDITABLE rulesheet (free-text allow/deny/environment lines,
   * persisted under ~/.dsh/). Written by the Web UI route and by confirmed
   * vibe_guard_rulesheet calls; merged over BUILTIN_RULES at review time.
   */
  readonly rulesheets: RulesheetStore
  /** callId → the rulesheet proposal an open vibe_guard_rulesheet call carries. */
  readonly rulesheetProposalsByCall = new Map<string, { allow: string[]; deny: string[]; environment: string[] }>()
  /** The user's own words, so a rule's text is the user's wording, not the paraphrase. */
  readonly userText: UserTextTracker | null
  /**
   * The agent's memory roots (discovered at startup, extended by the plugin
   * config). Calls that touch the agent's own memory are never blocked —
   * BUG-35: a blocked memory write silently loses knowledge.
   */
  memoryRoots: string[] = []
  /** Re-run memory-root discovery (wired by index.ts). Called on a miss, rate-limited. */
  rescanMemoryRoots?: () => string[]
  private lastMemoryRescan = 0
  /** Reflect + escalate. Null = off (soft blocks go straight to the user). */
  reflect: Reflector | null = null
  /**
   * Auto-approval config. Null = off. When set and enabled, the gate consults the
   * reviewer automatically at ask time for the configured classes — the model is
   * only invoked on calls the deterministic gate already flagged.
   */
  autoReview: { enabled: boolean; classes: Set<string> } | null = null
  /**
   * scope → the in-flight execution, so the reviewer can reach the session's model
   * route (and the auto-fire path can hand it over without a tool round trip).
   */
  readonly execByScope = new Map<string, any>()
  /** True while the host sandbox is the Vibe Guard preset (workspace-write). Any other pick (full access, read-only) is the user's own, so the guard stands down. */
  hostIsPreset: (sessionId: string) => boolean = () => true
  /** Session lookup by id, for following subagent lineage to the parent's user messages (2026-12-17). Unset = no lineage walk. */
  sessionById: ((sessionId: string) => { header?: { parentSession?: string } } | undefined) | null = null
  readonly policy: Policy
  /** callId → the open request, so the answerer can map a decision back to the exact parsed command, capability and host. */
  readonly requestsByCall = new Map<string, { tool: string; capability: Capability; scope: string; host: string | null; fingerprint: string; ruleId?: string; escalate?: string; rulesheet?: boolean }>()
  /** callId → the rule that call proposed, so the confirmed call can be written. */
  readonly rulesByCall = new Map<string, string>()
  /**
   * callId → the raw command text and class of every classified call. Host-side
   * escalations (sandbox_permissions on bash/fs) reach the approval waterfall
   * WITHOUT a vibe-guard ask, so the answerer needs this to review the actual
   * command instead of the agent's one-line justification. Capped: oldest entry
   * drops first.
   */
  readonly commandByCall = new Map<string, { command: string; cls: string; scope: string; fingerprint: string; paths?: string[]; root?: string; opaque?: boolean }>()
  /**
   * callId → the auto-tier decision of THIS call (the gate's escalation
   * interception or decideAutoTier), carrying the classifier-voice refusal
   * reason (BUG-55). The ApprovalOutcome union is closed and reason-less, so
   * the harness would otherwise synthesize "the user rejected ..." from a bare
   * `'rejected'`; this cache is what lets the guard hand the agent ITS voice
   * instead — via the gate's own deny (escalation path) or the post-execute
   * rewriter (self-approving tools like plugin_manager). Capped: oldest entry
   * drops first.
   */
  readonly autoDecisions = new Map<string, { outcome: 'allowed-once' | 'rejected'; reason: string }>()
  /**
   * callId → the FINAL guard-voice denial reason (R5 / review LOW-10). Written
   * once per rejection by recordBlocked (the single voice every auto-tier
   * block goes through) and consumed by the post-execute rewriter. This map is
   * the eviction survivor: autoDecisions and chatNotes are capped with
   * oldest-drops, so under load a rejected call's entry could be evicted
   * BEFORE post-execute, and the rewriter would then fall through to the
   * harness's synthesized "the user rejected ..." text — the BUG-55 regression
   * the cache exists to prevent. Only rejections land here, so the cap (500
   * rejections inside the deny→post-execute window) is far harder to hit than
   * the per-call maps'.
   */
  readonly denialReasons = new Map<string, string>()
  /**
   * callId → the ONE chat feedback line for a call the guard decided (reviewer
   * allow, deterministic allow, or block), for the post-execute rewriter to
   * append to the tool result — so the agent AND the user see what happened.
   * `blocked` marks the deny lines (the reason text already rides the result).
   * Consumed once by the rewriter; capped, oldest entry drops first.
   */
  readonly chatNotes = new Map<string, { text: string; blocked: boolean }>()
  /**
   * Session lookup for the workspace root (MED-3): the view needs it so
   * `project`-scoped rules — which key on the root, not on any session — show
   * up in the tab like the rules they govern. Wired from the host's session
   * registry; unset = no project rules in the view (decision path unaffected).
   */
  sessionRoot: ((sessionId: string) => string | null) | null = null

  constructor(table: ClassTable = DEFAULT_TABLE, rules: RuleStore | null = null, userText: UserTextTracker | null = null, rulesheets: RulesheetStore | null = null) {
    this.rules = rules ?? new RuleStore()
    this.rulesheets = rulesheets ?? new RulesheetStore(null)
    this.userText = userText
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table, this.rules)
    // ONE choke point for every decision (allow, deny, ask): telemetry row +
    // trajectory record. Both are read lazily so they can be attached later.
    this.audit.sink = (d0) => {
      const meta = this.callMeta.get(d0.id)
      const d = meta === undefined ? d0 : { ...d0, ...meta }
      try { this.telemetry?.decision(d) } catch (e) { logWarn('telemetry', 'decision write failed', e) }
      try { this.trajectory?.record('decision', d.session, { ...d }) } catch (e) { logWarn('trajectory', 'decision record failed', e) }
    }
  }

  /** Revoke a grant, a capability grant, or a rule. A rule is revoked by its id. */
  revoke(fingerprint: string): boolean {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint) || this.rules.revoke(fingerprint)
  }

  /** A rule is revoked by id, and only through the user's own action. */
  revokeRule(id: string): boolean {
    return this.rules.revoke(id)
  }

  /**
   * True when this call is a memory write: it touches the agent's own memory
   * without carrying anything stricter through it. Memory writes are never
   * blocked (BUG-35): not by the class table, not by a user deny rule, not by
   * the secrets filename heuristic — a memory file named `token.md` is a note,
   * not a credential store.
   *
   * The test is "ANY resolved path lives under a memory root", not "every": a
   * compound command like `echo x >> memory/y.md` carries stray operand paths
   * (the word `x` resolves to a non-memory path) that are not real targets, and
   * an every-paths test would reject legitimate memory writes over them (review
   * B7). The stricter classes are excluded below, so what cannot be smuggled
   * through: network (memory flowing OUT is exfiltration), destructive
   * (deleting memory is a different act), exec (runs unseen code), rule-write.
   * A `secrets` class passes only when EVERY path is memory — then it is the
   * filename heuristic firing on a note; a real secret path
   * (`cat ~/.ssh/id_rsa | tee memory/x.md`) keeps the tier.
   */
  isMemoryWrite(call: ClassifiedCall, root?: string): boolean {
    if (this.memoryRoots.length === 0 || call.opaque || call.paths.length === 0) return false
    if (!['read-only', 'workspace-write', 'outside-workspace', 'secrets'].includes(call.cls)) return false
    if (call.cls === 'secrets') return call.paths.every((p) => isMemoryPath(p, this.memoryRoots))
    // R8: a memory path only lifts the call when every OTHER path is a stray operand
    // word (resolves inside the workspace). `cp /tmp/x ~/.bashrc memory/` keeps its tier.
    if (!call.paths.some((p) => isMemoryPath(p, this.memoryRoots))) return false
    return call.paths.every((p) => isMemoryPath(p, this.memoryRoots) || (root !== undefined && (p === root || p.startsWith(`${root}/`))))
  }

  /**
   * Roots are discovered at startup; a memory dir created later (a new project)
   * would be missed until restart. On a miss, rescan — at most once per 30 s
   * (A4), so a path-guessing agent cannot make this a hot loop.
   */
  isMemoryWriteRescan(call: ClassifiedCall, now = Date.now(), root?: string): boolean {
    if (this.isMemoryWrite(call, root)) return true
    if (this.rescanMemoryRoots === undefined || call.opaque || call.paths.length === 0) return false
    if (now - this.lastMemoryRescan < 30_000) return false
    this.lastMemoryRescan = now
    const fresh = this.rescanMemoryRoots()
    if (fresh.length === this.memoryRoots.length && fresh.every((r, i) => r === this.memoryRoots[i])) return false
    this.memoryRoots = fresh
    return this.isMemoryWrite(call, root)
  }

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    const caps = this.capabilities.view(session)
    // MED-3: a `project`-scoped rule keys on the workspace root, not on any one
    // session, so the view must pass the root or those rules stay invisible here
    // even though the decision path honors them.
    const project = session === 'current' ? null : this.sessionRoot?.(session) ?? null
    const rules = this.rules.view(session, project ?? undefined)
    return {
      mode: this.currentTier(session),
      classes: this.policy.table,
      // Secrets prefixes plus the user's confirmed deny / never-read targets: a
      // deny rule is what a rule can add to, never what it can lift.
      denyList: [...SECRET_PREFIXES, ...rules.filter((r) => r.confirmed && r.effect !== 'allow' && r.target !== null).map((r) => r.target as string)],
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      capabilityGrants: caps.grants,
      pending: caps.pending,
      rules,
      rulesheet: this.rulesheets.view(),
      ledger: scope.ledger,
      decisions: this.audit.view(session),
      revoke: (fingerprint: string) => this.revoke(fingerprint),
    }
  }

  /**
   * The tier the user selected, PER SESSION. The class table is global policy,
   * but the tier is a user pick: switching it in session A must not silently
   * change what session B enforces while B keeps the old host knobs. A session
   * with no entry falls back to the default (the last tier applied without a
   * session id — what a restart restores).
   */
  private tiers = new Map<string, 'auto' | 'ask'>()
  private defaultTier: 'auto' | 'ask' = 'auto' // `ask` = Vibe Guard off

  /**
   * Apply a tier. Without a session id it becomes the DEFAULT for sessions
   * without their own entry (and clears per-session overrides — the restart
   * path); with one, it moves only that session. Secrets stay reviewable (ask)
   * and rule-write stays a confirmed call at every tier.
   *
   * BUG-80: `'current'` is the routes' "no session id" sentinel (a session the
   * picker has not named yet), NOT a session key. Passing it through used to
   * store a dead per-session entry under the literal key `'current'` while the
   * default tier stayed put — the picker showed one tier, the gate enforced
   * another. It now takes the default path, exactly like `undefined`.
   */
  applyTier(tier: 'auto' | 'ask', sessionId?: string): VibeGuardView {
    if (sessionId === undefined || sessionId === 'current') {
      this.tiers.clear()
      this.defaultTier = tier
    } else {
      setCapped(this.tiers, sessionId, tier)
    }
    return this.view(sessionId ?? 'current')
  }

  currentTier(sessionId?: string): 'auto' | 'ask' {
    return sessionId === undefined ? this.defaultTier : (this.tiers.get(sessionId) ?? this.defaultTier)
  }
}
