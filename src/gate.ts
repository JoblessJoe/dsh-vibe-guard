/**
 * The vibe-check stage: one ordered pre-execute listener.
 *
 * Kept separate from the cordis wiring so the decision path can be tested without
 * a runtime. Precedence inside the listener:
 *
 *   deny?  → {kind:'deny'}
 *   ledger hit (user-sourced)? → {kind:'allow'}
 *   class default auto? → {kind:'allow'}
 *   else → {kind:'ask'}   (resolved by ctx.approval; fails closed without an answerer)
 *
 * @module dsh-vibe-guard/gate
 */

import { classify, resolvePath, RULE_TOOL, RULESHEET_TOOL } from './classifier.ts'
import { PRIOR_APPROVALS_TO_AUTO } from './ledger.ts'
import { capabilityFor } from './capabilities.ts'
import { ESCALATE_TOOL, semKey } from './reflect.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from './guard.ts'
import type { RuleEffect, RuleScope } from './rules.ts'
import { projectKeyOf } from './rules.ts'
import { CALL_MAP_CAP, setCapped } from './consts.ts'
import { NEGATION_SOURCE, REVIEWER_FAILURE_HEAD, blockedLead } from './strings.ts'
import { resolve as pathResolve } from 'node:path'
import { logWarn } from './log.ts'

// The failure-head constant lives in strings.ts (shared with the guide side);
// re-exported here so existing importers keep working (telfixes.spec).
export { REVIEWER_FAILURE_HEAD } from './strings.ts'

export interface GateExec {
  name: string
  callId?: string
  arguments: unknown
  agent?: { session?: { id?: string; header?: { cwd?: string; parentSession?: string }; requestHeader?: () => unknown } }
  signal?: AbortSignal
  /** Set by aliasTool: the harness tool the agent really called, and every path it names (R13). */
  aliasOf?: string
  paths?: string[]
}

/**
 * The user's typed messages for a review, following subagent lineage (2026-12-17). A subagent session has NO user messages of its own — the user
 * never talks to it — so the reviewer's only authority was the agent's own
 * untrusted claims and it blocked task work ("no user request is visible";
 * 14 false blocks in one week of telemetry). The harness records the creating
 * session in `header.parentSession`, so walk that chain and use the closest
 * ancestor's user text, labeled as task context. Only user-sourced text ever
 * reaches the reviewer (the tracker filters), so the trust rule holds: agent
 * prose and tool outputs are still never shown.
 */
export function userMessagesFor(
  guard: VibeGuard,
  sessionId: string,
  session: { header?: { parentSession?: string } } | undefined,
  limit = 10,
): { userMessages: string[]; taskContext: boolean } {
  const direct = guard.userText?.recent(sessionId, limit) ?? []
  if (direct.length > 0 || session === undefined || session.header?.parentSession === undefined) {
    return { userMessages: direct, taskContext: false }
  }
  let cursor: { header?: { parentSession?: string } } | undefined = session
  const seen = new Set<string>([sessionId])
  while (cursor !== undefined && cursor.header?.parentSession !== undefined) {
    const parent = cursor.header.parentSession
    if (seen.has(parent)) break
    seen.add(parent)
    const messages = guard.userText?.recent(parent, limit) ?? []
    if (messages.length > 0) return { userMessages: messages, taskContext: true }
    try {
      cursor = guard.sessionById?.(parent)
    } catch (e) { logWarn('gate', `parent session lookup failed (${parent})`, e); cursor = undefined }
  }
  return { userMessages: direct, taskContext: false }
}

export type GateDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'cancel' }
  | { kind: 'ask'; reason?: string; displayReason?: Record<string, string> }

/** Classes that bounce once for reflection instead of asking at once. */
const SOFT = new Set(['network', 'outside-workspace', 'destructive', 'exec', 'secrets'])

/** Read-only plugin-manager actions: safe to wave through with the guard on. */
const PM_READONLY = new Set(['list_plugins', 'list_bundles', 'list_version_exemptions'])
/** Classes the deterministic layer already judged safe: their sandbox escalation
 *  is a formality, no reviewer round trip needed. */
const BENIGN = new Set(['read-only', 'workspace-write'])
/** Classes the reviewer may never decide: rule writes exist precisely so no
 *  automated judge can wave them through. Secrets ARE reviewable (BUG-54). */
const NEVER_REVIEWABLE = new Set(['rule-write'])

/**
 * Whether one of the user's messages names `needle` WITHOUT negating it.
 * A negation ("do NOT install X", "never remove X") disqualifies the mention —
 * a substring match on "install" alone read "do not install dsh-foo" as
 * authorization for that exact install. Two refinements (review B6): the needle
 * must match at a WORD boundary (`install_bundle` inside "reinstall_bundle_dsh-foo"
 * is not a mention of `install_bundle`), and a negation AFTER the mention counts
 * too ("install X — actually don't" is a refusal, not authorization).
 */
const NEGATION = new RegExp(NEGATION_SOURCE, 'i')
function userNamed(messages: string[], needle: string): boolean {
  const re = new RegExp(`(^|[^\\w])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`, 'gi')
  return messages.some((m) => {
    for (const match of m.matchAll(re)) {
      const idx = (match.index ?? 0) + match[1].length
      const before = m.slice(Math.max(0, idx - 80), idx)
      const after = m.slice(idx + needle.length, idx + needle.length + 40)
      if (!NEGATION.test(before) && !NEGATION.test(after)) return true
    }
    return false
  })
}

/**
 * User-named project (2026-12-28): "pls change the code in project X" —
 * reads and writes inside a project the user's OWN messages name are never
 * blocked. The user's typed message is the authority (same principle as the
 * plugin_manager fast-path, negation-checked); a user deny rule still wins
 * (it returns as a hard deny before any of this runs). Scoped to project
 * reads and writes only — destructive, network, secrets and rule-write keep
 * their gating, and everything else still reaches the reviewer.
 */
export const USER_PROJECT_CLASSES = new Set(['read-only', 'workspace-write', 'outside-workspace'])

/**
 * Directory names too generic to count as "a project the user named": a
 * mention of "build", "docs" or "src" inside a task message must not
 * authorize every path that happens to have an ancestor with that name.
 */
const GENERIC_DIR_NAMES = new Set([
  'src', 'lib', 'libs', 'bin', 'build', 'dist', 'out', 'obj', 'target', 'tmp', 'temp', 'tmpdir',
  'logs', 'log', 'cache', 'caches', 'node_modules', 'vendor', 'test', 'tests', 'spec', 'specs',
  '__tests__', 'fixtures', 'docs', 'doc', 'documents', 'include', 'inc', 'pub', 'public',
  'private', 'static', 'assets', 'media', 'data', 'db', 'database', 'backup', 'backups',
  'var', 'usr', 'etc', 'home', 'root', 'users', 'user', 'mnt', 'opt', 'srv', 'dev', 'proc',
  'sys', 'run', 'main', 'master', 'staging', 'prod', 'production', 'projects', 'project',
  'code', 'codebase', 'repo', 'repos', 'work', 'workspace', 'workspaces', 'files',
  'downloads', 'desktop', 'share', 'shared', 'debug', 'release',
])

/**
 * Does any path's ancestor (bounded walk) match something the user named in
 * their own recent messages — by full path or by directory name (word
 * boundary, negation-checked, not a generic name)? Home-directory names are
 * covered by the generic list; a match on the literal "/home/u" only fires if
 * the user typed that exact path, which is what they asked for.
 */
/** System trees a casual word ("nginx", "ssh") must never unlock: no project lives there. */
const SYSTEM_TREES = /^\/(etc|usr|var|boot|root|bin|sbin|lib|lib32|lib64|sys|proc|dev|run|srv|opt|snap|System|Library|Applications|private)(\/|$)/

export function userNamedProject(guard: VibeGuard, scope: string, paths: string[]): boolean {
  if (paths.length === 0) return false
  // A path is only "a project the user named" when it is not system territory and no
  // component is a dot-directory (~/.ssh, ~/.config, …): one word in a message must not
  // authorize writes there.
  paths = paths.filter((p) => !SYSTEM_TREES.test(p) && !p.split('/').some((seg) => seg.startsWith('.') && seg.length > 1 && seg !== '..'))
  if (paths.length === 0) return false
  const asked = guard.userText?.recent(scope, 5) ?? []
  if (asked.length === 0) return false
  const word = (needle: string) => new RegExp(`(^|[^\\w-])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`, 'gi')
  for (const p of paths) {
    let dir = p
    for (let hop = 0; hop < 8; hop++) {
      const base = dir.slice(dir.lastIndexOf('/') + 1)
      if (base.length >= 3 && !GENERIC_DIR_NAMES.has(base.toLowerCase())) {
        // Negation-checked: a match only counts when it is not inside the user's
        // own negation window ("don't touch project-x"). userNamed does that via
        // a single boundary pattern; for the per-segment needle we inline it.
        const hit = asked.some((m) => {
          for (const match of m.matchAll(word(dir))) {
            const idx = (match.index ?? 0) + match[1].length
            const before = m.slice(Math.max(0, idx - 80), idx)
            const after = m.slice(idx + dir.length, idx + dir.length + 40)
            if (!NEGATION.test(before) && !NEGATION.test(after)) return true
          }
          for (const match of m.matchAll(word(base))) {
            const idx = (match.index ?? 0) + match[1].length
            const before = m.slice(Math.max(0, idx - 80), idx)
            const after = m.slice(idx + base.length, idx + base.length + 40)
            if (!NEGATION.test(before) && !NEGATION.test(after)) return true
          }
          return false
        })
        if (hit) return true
      }
      const parent = dir.slice(0, dir.lastIndexOf('/')) || '/'
      if (parent === dir) break
      dir = parent
    }
  }
  return false
}

/**
 * The guard's own block voice (BUG-53/BUG-55): names the decider, states the
 * user never saw the call, and forbids workarounds. Every auto-tier block the
 * plugin can produce goes through this, so the agent never reads a classifier
 * or policy block as a USER rejection. The lead sentence is the shared
 * `blockedLead` (strings.ts) — the system-prompt guide quotes the same phrase.
 */
export function classifierDenyReason(decider: string, head: string): string {
  const lead = `${blockedLead(decider)} ${head}.`
  // A reviewer failure is not a verdict: one retry is the right move, not "do not retry".
  if (head.includes(REVIEWER_FAILURE_HEAD)) return `${lead} Retry the exact call once; if it fails again, explain to the user.`
  const tail = ' Do not retry or work around it; explain to the user and ask how to proceed.'
  // Only the classifier reads the user's chat; the deterministic policy ignores it.
  return decider === 'auto-approval classifier'
    ? `${lead}${tail} If the user says in chat that they want this, the classifier will see that on the next try.`
    : `${lead}${tail}`
}

/**
 * The chat feedback marker (2026-12-26): a small deterministic line the
 * post-execute rewriter appends to the tool result of every call the guard
 * decided, so the agent AND the user see what happened — an allowed flagged
 * call runs with a visible `[vibe-guard] reviewer allowed ...` line, and a
 * block carries the `[vibe-guard] blocked` marker next to the classifier's
 * reason. Only calls the gate flagged/reviewed or blocked get a note; plain
 * unflagged calls pass through with nothing appended. The line lives in the
 * tool result (per-call chatNotes, consumed once), never in the system prompt.
 */
export const CHAT_TAG = '[vibe-guard]'

/** Record one chat feedback line for a callId (capped, oldest drops first). */
export function chatNote(guard: VibeGuard, callId: string | undefined, text: string, blocked: boolean): void {
  if (callId === undefined) return
  // LOW-11: `>=` BEFORE the insert, so the steady state is exactly CALL_MAP_CAP
  // (the old `> CAP` let every capped map sit at CAP+1).
  if (guard.chatNotes.size >= CALL_MAP_CAP) {
    const oldest = guard.chatNotes.keys().next()
    if (!oldest.done) guard.chatNotes.delete(oldest.value)
  }
  guard.chatNotes.set(callId, { text, blocked })
}

/** Add a line to a call's existing allow note (or start one); a block note is left alone. */
export function chatNoteAppend(guard: VibeGuard, callId: string | undefined, text: string): void {
  if (callId === undefined) return
  const prior = guard.chatNotes.get(callId)
  if (prior?.blocked === true) return
  chatNote(guard, callId, prior === undefined ? text : `${prior.text}\n${text}`, false)
}

/**
 * The single voice for auto-tier decisions (review R1): ONE pair of recorders
 * that every auto-tier block/allow goes through — the gate's own conversion AND
 * decideAutoTier's backstop — so the agent reads one voice no matter which
 * site decided. The per-site `head` still names that site's actual reason; the
 * helper owns the audit row and the guard-voice wrapper around it.
 */
export interface AutoTierSite {
  guard: VibeGuard
  scope: string
  callId: string | undefined
  tool: string
  command: string
  fingerprint: string
  cls: string
  provenance: 'reviewer' | 'class-default'
  /** Present on the gate's own rows (it measured the call); absent on decideAutoTier's. */
  latencyMs?: number
  /** Sandbox level the call escalated to, when it did. */
  sandbox?: string
}

/** Record one blocked auto-tier call: a single audit row plus the guard-voice
 *  deny reason the caller hands the agent (never the harness's "user rejected").
 *  Also records the reason against the callId in `guard.denialReasons` (R5):
 *  autoDecisions and chatNotes are capped with oldest-drops, so under load a
 *  rejection's entry could be evicted before post-execute and the rewriter
 *  would fall through to the harness's "the user rejected ..." synthesis. This
 *  map is the voice survivor — only rejections land in it, and the rewriter
 *  consumes the entry once the voice has been delivered. */
export function recordBlocked(site: AutoTierSite & { decider: string; head: string }): string {
  site.guard.audit.record({
    id: site.callId ?? crypto.randomUUID(), at: Date.now(), session: site.scope,
    tool: site.tool, command: site.command, fingerprint: site.fingerprint,
    cls: site.cls, outcome: 'deny',
    reason: `blocked: ${site.head} — not a user decision; the user never saw this call.`,
    provenance: site.provenance,
    ...(site.latencyMs !== undefined ? { latencyMs: site.latencyMs } : {}),
  })
  const agentReason = classifierDenyReason(site.decider, site.head)
  if (site.callId !== undefined) {
    if (site.guard.denialReasons.size >= CALL_MAP_CAP) {
      const oldest = site.guard.denialReasons.keys().next()
      if (!oldest.done) site.guard.denialReasons.delete(oldest.value)
    }
    site.guard.denialReasons.set(site.callId, agentReason)
  }
  return agentReason
}

/** Record one allowed auto-tier call: exactly one audit row with the FINAL outcome. */
export function recordAllowed(site: AutoTierSite & { reason: string }): void {
  site.guard.audit.record({
    id: site.callId ?? crypto.randomUUID(), at: Date.now(), session: site.scope,
    tool: site.tool, command: site.command, fingerprint: site.fingerprint,
    cls: site.cls, outcome: 'auto', reason: site.reason, provenance: site.provenance,
    ...(site.sandbox !== undefined ? { sandbox: site.sandbox } : {}),
    ...(site.latencyMs !== undefined ? { latencyMs: site.latencyMs } : {}),
  })
}

/**
 * The reviewer backstop (failure streak / session cap) just switched this session
 * to "reviewer off": say so ONCE, at the moment it happens, not only on the next
 * blocked call (T14).
 */
function noteBackstop(guard: VibeGuard, scope: string): void {
  const why = guard.reflect?.unavailableReason(scope) ?? null
  if (why === null || guard.backstopNoted.has(scope)) return
  guard.backstopNoted.add(scope)
  guard.emit('review-backstop-tripped', scope, { reason: why },
    `${CHAT_TAG} auto-review is now off for this session (${why}); flagged calls are blocked without review until the reviewer recovers (failures retry on their own; the review limit only resets in a new session).`)
}

/** Seconds with one decimal, for the reviewer timing in the feedback line. */
function secs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
}

/** The reviewer's one-sentence reason as a quoted dash clause; '' when it gave none. */
const REASON_QUOTE_CAP = 160
/** R17: agent-sourced text embedded in a guard line must stay one line and cannot carry the marker. */
function inertLine(text: string): string {
  return String(text).replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ').split(CHAT_TAG).join('[vibe-guard ]')
}

function reasonClause(reason: string | null | undefined): string {
  if (reason === null || reason === undefined || reason.trim() === '') return ''
  const capped = inertLine(reason.trim())
  const shown = capped.length > REASON_QUOTE_CAP ? `${capped.slice(0, REASON_QUOTE_CAP - 1).trimEnd()}…` : capped
  return ` — "${shown}"`
}

/** Resolve a rule target to an absolute path for the deny match. */
function ruleTargetPath(args: Record<string, unknown>, root: string): string | null {
  const raw = typeof args.target === 'string' ? args.target.trim() : ''
  if (raw === '') return null
  if (raw.startsWith('/') || raw.startsWith('~')) return resolvePath(raw)
  return resolvePath(pathResolve(root, raw))
}

/**
 * A3: harness tools that do what a gated tool does under another name/shape. They are
 * rewritten to the gated equivalent so the same classifier, tiers and audit row apply:
 * - `terminal_send {text}` types a command into a persistent shell → `bash`.
 * - `str_replace_editor {command, path}` → `read` (view) / `write` (create, str_replace, insert).
 * - `apply_patch {input}` writes/deletes the files named by its `*** Add|Update|Delete File:` lines
 *   → `write` on the worst path (a non-workspace one first, so an outside/secrets target is judged).
 * Every other harness tool is documented in WHAT-IT-DOES (ungated list).
 */
export function aliasTool(exec: GateExec): GateExec {
  const a = (exec.arguments ?? {}) as Record<string, unknown>
  if (exec.name === 'terminal_send') return { ...exec, aliasOf: exec.name, name: 'bash', arguments: { command: String(a.text ?? '') } }
  if (exec.name === 'str_replace_editor') return { ...exec, aliasOf: exec.name, paths: [String(a.path ?? '')], name: a.command === 'view' ? 'read' : 'write', arguments: { file_path: String(a.path ?? '') } }
  if (exec.name === 'apply_patch') {
    const files = [...String(a.input ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$|^\*\*\* Move to:\s*(.+?)\s*$/gm)].map((m) => m[1] ?? m[2])
    const root = exec.agent?.session?.header?.cwd ?? process.cwd()
    const rank = (f: string) => ({ secrets: 3, 'outside-workspace': 2 } as Record<string, number>)[classify('write', { file_path: f }, root, (p) => resolvePath(p)).cls] ?? 0
    const worst = files.sort((x, y) => rank(y) - rank(x))[0]
    return { ...exec, aliasOf: exec.name, paths: files, name: 'write', arguments: { file_path: worst ?? '' } }
  }
  return exec
}

/**
 * Build the listener. `next()` is the pipeline's terminal default, which allows.
 * The pipeline itself resolves `ask` through ctx.approval; the gate does not.
 */
export function createGate(guard: VibeGuard) {
  return async function gate(exec: GateExec, next: () => Promise<GateDecision>): Promise<GateDecision> {
    if (exec.signal?.aborted) return { kind: 'cancel' }
    exec = aliasTool(exec)
    // R13: the decision rows say `write`/`bash`; the sink adds the real tool and all paths from here.
    if (exec.aliasOf !== undefined && exec.callId !== undefined) setCapped(guard.callMeta, exec.callId, { aliasOf: exec.aliasOf, ...(exec.paths !== undefined ? { paths: exec.paths } : {}) })

    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    // The rule tools are gated too: their class is rule-write and can never be
    // auto-allowed, so a rule/rulesheet proposal always reaches the user.
    const isRule = exec.name === RULE_TOOL || exec.name === RULESHEET_TOOL
    const isEscalate = exec.name === ESCALATE_TOOL
    if (!isCommand && !isPath && !isRule && !isEscalate) {
      // R15: not gated, but not silent either — a cheap rate-limited record that it ran.
      guard.observeUngated(exec.agent?.session?.id ?? 'session:anonymous', exec.name, exec.arguments)
      return next()
    }

    // Escalation: always a user prompt, never auto. Only the answerer, on approval,
    // records the one-shot escalation for the exact target command.
    // This branch runs BEFORE the hostIsPreset check below on purpose: an
    // escalation is a request to the USER, and the user's prompt must not be
    // swallowed just because this session's sandbox is not the Vibe Guard preset.
    if (isEscalate) {
      const a = (exec.arguments ?? {}) as Record<string, unknown>
      const sid = exec.agent?.session?.id ?? 'session:anonymous'
      const cwd = exec.agent?.session?.header?.cwd ?? process.cwd()
      const target = String(a.command ?? '')
      // LOW-12: record the target's REAL class (the classifier computed it), not
      // a hardcoded 'destructive' — an escalate target that classifies as, say,
      // network or secrets must keep its class in the audit row.
      const call = classify('bash', { command: target }, cwd, (p) => resolvePath(p))
      if (exec.callId !== undefined) {
        guard.commandByCall.set(exec.callId, { command: target, cls: call.cls, scope: sid, fingerprint: call.fingerprint, paths: call.paths, root: cwd })
        guard.requestsByCall.set(exec.callId, {
          tool: exec.name, capability: capabilityFor('rule-write', null), scope: sid, host: null,
          fingerprint: `escalate:${call.fingerprint}`, escalate: call.fingerprint,
        })
      }
      const reason = `escalate: the agent asks to run a blocked command: ${target} — its reason: ${String(a.reason ?? '(none)')}`
      // R25: the decision log shows the agent's ask, not only the later ask-outcome event.
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: sid, tool: exec.name, command: target,
        fingerprint: `escalate:${call.fingerprint}`, cls: call.cls, outcome: 'ask', reason, provenance: 'class-default',
      })
      return { kind: 'ask', reason }
    }

    // Intervene only when the Vibe Guard preset is selected: tier not off AND the host sandbox is its preset.
    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const session = exec.agent?.session
    const scope = session?.id ?? 'session:anonymous'
    if (!guard.hostIsPreset(scope)) {
      // The guard is inert here — say so ONCE per session instead of letting the
      // user assume they are guarded (T22).
      if (!guard.inertNoted.has(scope)) {
        guard.inertNoted.add(scope)
        guard.emit('guard-inert', scope, { reason: 'host sandbox is not workspace-write', tool: exec.name },
          `${CHAT_TAG} not guarding this session: its sandbox is not workspace-write, so Vibe Guard stands down.`)
      }
      // R14: standing down is not going silent — one cheap row per call (tool + what it was asked to do).
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: String(args.command ?? args.file_path ?? args.path ?? '').slice(0, 2000), fingerprint: '', cls: 'unclassified',
        outcome: 'auto', reason: 'auto: not classified — this session\'s sandbox is not the Vibe Guard preset, so the guard stood down.', provenance: 'guard-inert',
      })
      return next()
    }
    const root = session?.header?.cwd ?? process.cwd()
    const t0 = performance.now()
    const call = classify(exec.name, args, root, (p) => resolvePath(p))
    const host = call.hosts[0] ?? null
    const capability = capabilityFor(call.cls, call.paths[0] ?? host)
    // `scope: 'project'` rules key on the workspace root, so they apply across
    // every session opened in this checkout.
    const project = projectKeyOf(root)

    // Every classified call remembers its raw command + class, so the answerer can
    // review host-side sandbox escalations that never produced a vibe-guard ask.
    // Capped: a long session drops the oldest entries instead of growing forever.
    if (exec.callId !== undefined) {
      guard.commandByCall.set(exec.callId, {
        command: isCommand ? String(args.command ?? '') : call.summary,
        cls: call.cls, scope, fingerprint: call.fingerprint, paths: call.paths, root, opaque: call.opaque,
      })
      if (guard.commandByCall.size >= CALL_MAP_CAP) {
        const oldest = guard.commandByCall.keys().next()
        if (!oldest.done) guard.commandByCall.delete(oldest.value)
      }
    }

    // A sandbox-escalation retry in the auto tier is decided HERE, in the
    // guard's voice (BUG-55). If the gate let the call through, the tool body
    // would ask the approval channel, the answerer's auto-tier decision would
    // come back as the reason-less `'rejected'`, and the harness would
    // synthesize "the user rejected escalating this command ..." — text the
    // agent reads as a human refusal although the classifier decided. Blocking
    // at the gate keeps the decider named and never reaches that synthesis.
    const wantsEscalation = guard.currentTier(scope) === 'auto'
      && (isCommand || isPath)
      && typeof args.sandbox_permissions === 'string' && (args.sandbox_permissions as string).length > 0
    // Recorded on every decision row of this call and named in the chat (B1/T7).
    const sandbox = wantsEscalation ? String(args.sandbox_permissions) : undefined
    const sandboxField = sandbox !== undefined ? { sandbox } : {}
    const sandboxLine = `${CHAT_TAG} this call ran with the sandbox raised to ${sandbox}${String(args.justification ?? '') !== '' ? ` (reason given: "${inertLine(String(args.justification).slice(0, 160))}")` : ''}.`
    /**
     * The `next()` exit for a call that may carry a sandbox escalation.
     * `preApproved` is for the exits where the call is already cleared — the
     * reviewer just allowed this exact command at the gate, a memory write
     * (BUG-35: never blocked), or a user-approved secrets escalation: the
     * escalation rides that decision instead of paying for a second review
     * that could contradict it. Otherwise the auto-tier decision runs here,
     * and a refusal becomes the gate's own deny in the classifier voice.
     */
    const allowOrBlockEscalation = async (preApproved = false): Promise<GateDecision> => {
      if (!wantsEscalation) return next()
      const callId = exec.callId
      const escDetail = { tool: exec.name, permissions: String(args.sandbox_permissions), justification: String(args.justification ?? ''), command: String(args.command ?? '') }
      if (preApproved) {
        guard.emit('sandbox-escalation', scope, { ...escDetail, outcome: 'allowed', via: 'pre-approved exit' })
        if (callId !== undefined) {
          if (guard.autoDecisions.size >= CALL_MAP_CAP) {
            const oldest = guard.autoDecisions.keys().next()
            if (!oldest.done) guard.autoDecisions.delete(oldest.value)
          }
          guard.autoDecisions.set(callId, { outcome: 'allowed-once', reason: '' })
        }
        chatNoteAppend(guard, callId, sandboxLine)
        return next()
      }
      const outcome = await decideAutoTier(guard, {
        toolName: exec.name,
        ...callId !== undefined ? { callId } : {},
        reason: `escalate sandbox to ${String(args.sandbox_permissions)}: ${String(args.justification ?? '(none)')}`,
        agent: exec.agent,
        ...exec.signal !== undefined ? { signal: exec.signal } : {},
      }, scope)
      guard.emit('sandbox-escalation', scope, { ...escDetail, outcome: outcome === 'allowed-once' ? 'allowed' : 'refused' })
      if (outcome === 'allowed-once') { chatNoteAppend(guard, callId, sandboxLine); return next() }
      // decideAutoTier recorded the audit row and cached the classifier-voice
      // reason; hand it to the pipeline as the gate's own deny and consume the
      // cache so the post-execute rewriter does not restate it.
      const cached = callId !== undefined ? guard.autoDecisions.get(callId) : undefined
      if (callId !== undefined) guard.autoDecisions.delete(callId)
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      return { kind: 'deny', reason: cached?.reason ?? classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it') }
    }

    // Memory writes are never blocked (BUG-35). Every resolved path lives in the
    // agent's own memory, so this passes BEFORE the class table, the deny rules
    // and the secrets tier: the guard is the wrong layer to lose knowledge at.
    // Destructive and network calls touching memory keep their gating — the
    // guarantee is about writing and reading memory, not deleting or fetching.
    // A confirmed user deny rule still wins over the memory bypass (the docs call deny
    // rules the one hard wall): a rule written against a memory path is the user's choice.
    if (guard.isMemoryWriteRescan(call, Date.now(), root) && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined) {
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
        reason: "auto: memory write — the agent's own memory files are never blocked.",
        provenance: 'class-default', ...sandboxField,
        latencyMs: performance.now() - t0,
      })
      return allowOrBlockEscalation(true)
    }

    // A user-approved escalation lifts a secrets call for THIS exact call, once.
    // A user-written deny / never-read rule is never lifted. Every host of the
    // call is checked against the deny rules (BUG-57).
    if (guard.reflect !== null && call.cls === 'secrets'
      && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined
      && guard.reflect.takeEscalation(scope, call.fingerprint)) {
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
        reason: 'auto: the user approved an escalation for this exact command.', provenance: 'approval-click', ...sandboxField,
        latencyMs: performance.now() - t0,
      })
      // A secrets read is never chat-silent, even when the user approved it.
      chatNote(guard, exec.callId, `${CHAT_TAG} allowed a secrets-class call (${inertLine(call.summary.slice(0, 120))}): you approved an escalation for this exact command.`, false)
      return allowOrBlockEscalation(true)
    }

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      // BUG-57: the allowlist check runs over EVERY host of a compound command.
      hosts: call.hosts,
      tool: exec.name,
      command: call.summary,
      capability,
      // A rule is keyed on its action and its resolved target, so a deny rule for
      // folder x covers a write inside x from any tool.
      path: isRule ? ruleTargetPath(args, root) : (call.paths[0] ?? null),
      paths: isRule ? undefined : call.paths,
      ruleAction: isRule ? String(args.action ?? '') : call.fingerprint,
      commandPart: call.commandPart,
      opaque: call.opaque,
      insideWorkspace: call.insideWorkspace,
      webResearch: guard.userText?.webResearchActive(scope) === true,
      project,
    })

    // Guard off (ask tier): the host's own rules decide everything — EXCEPT the
    // three things that are never lifted: the secrets review, the rule-write
    // confirmation, and a user deny rule. A deny rule is permanent across tier
    // changes (policy.ts: "nothing, including a later allow rule or a tier
    // change, lifts it") — the old stand-down overwrote policy `deny` to `auto`
    // and silently allowed `rm -rf <denied-path>` at the ask tier (BUG-59).
    // (The gate used to stand down completely here, which also left
    // `cat ~/.ssh/id_rsa` to the host sandbox — and workspace-write does not block
    // reads outside the workspace.)
    let mode = resolution.mode
    let reason = resolution.reason
    if (guard.currentTier(scope) === 'ask' && call.cls !== 'secrets' && call.cls !== 'rule-write' && !isRule && mode !== 'deny') {
      mode = 'auto'
      reason = "auto: Vibe Guard is off — the host's own rules decide. Only the secrets review, rule writes and user deny rules keep their guard."
    }

    // User-named project fast-path (2026-12-28): "pls change the code in
    // project X" — when the user's own recent messages name the target project,
    // reads and writes inside it are never blocked or flagged, whatever class
    // the call carries. The user's typed request is the authority (same
    // principle as the plugin_manager fast-path). A deny rule (user deny, or
    // any rule that resolved to mode deny) still wins: this check runs AFTER
    // policy resolution and refuses to touch a deny verdict. Destructive,
    // secrets and rule-write keep their own gating and are NOT covered.
    if (mode === 'ask' && USER_PROJECT_CLASSES.has(call.cls) && call.opaque !== true
      && userNamedProject(guard, scope, call.paths)) {
      mode = 'auto'
      resolution.provenance = 'user-instruction'
      reason = `auto: the user named this project in their own messages — reads/writes inside it are never blocked.`
      // Visible, not silent: this skips review, so the chat says which path rode it.
      chatNote(guard, exec.callId, `${CHAT_TAG} allowed without review: you named this project in your messages (${inertLine(call.paths[0] ?? call.summary)}).`, false)
    }

    const decision = {
      id: exec.callId ?? crypto.randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      fingerprint: call.fingerprint,
      cls: call.cls,
      outcome: mode === 'auto' ? 'auto' : mode === 'deny' ? 'deny' : 'ask',
      reason,
      provenance: resolution.provenance,
      ...sandboxField,
      latencyMs: performance.now() - t0,
    }
    // The audit row is recorded ONCE per call, at the terminal point, with the
    // FINAL outcome (policy deny/auto, reviewer allow, auto-tier conversion deny,
    // or a genuine ask). Recording here would double-count every call that the
    // reviewer or the auto-tier conversion later re-decides.
    if (mode === 'deny') {
      guard.audit.record(decision)
      // The call is dead: drop its per-call bookkeeping so the capped maps do
      // not accumulate entries for commands that will never run (review B14).
      if (exec.callId !== undefined) {
        guard.requestsByCall.delete(exec.callId)
        guard.commandByCall.delete(exec.callId)
        guard.rulesByCall.delete(exec.callId)
      }
      // The hint is what the agent sees: escalate to the user, do not work around it.
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      return { kind: 'deny', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim() }
    }
    if (mode === 'auto') {
      // With a pending escalation the FINAL outcome is not yet known — the
      // escalation decision (decideAutoTier) records the single audit row.
      if (!wantsEscalation) guard.audit.record(decision)
      return allowOrBlockEscalation()
    }

    // Soft block: a reviewer verdict may allow it, else the user is asked. No bounce.
    // Peek, don't consume: an `ask` verdict must survive for the dedupe check below
    // (a retry of the same command must not pay for a second review).
    const sem = semKey(call.cls, call.paths, call.opaque)
    if (guard.reflect !== null && !isRule && guard.reflect.adoptRefusal(scope, call.fingerprint, sem)) {
      guard.emit('review-cached', scope, { cls: call.cls, fingerprint: call.fingerprint, command: call.summary })
    }
    if (guard.reflect !== null && SOFT.has(call.cls) && !isRule) {
      const v = guard.reflect.peekVerdict(scope, call.fingerprint)
      if (v === 'allow') {
        // Read the reason BEFORE takeVerdict consumes the stored verdict.
        const rReason = guard.reflect.peekReason(scope, call.fingerprint)
        guard.reflect.takeVerdict(scope, call.fingerprint)
        guard.audit.record({ ...decision, outcome: 'auto', provenance: 'reviewer',
          reason: "auto: a separate reviewer (cached verdict) found your typed messages authorize this call." })
        chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) — the reviewer's stored verdict for this exact command applies${reasonClause(rReason)}`, false)
        return allowOrBlockEscalation(true)
      }
      // A stored `ask` verdict falls through to the single auto-tier conversion
      // below, which blocks it in the classifier's voice (BUG-53).
    }

    // Auto-approval: consult the reviewer model HERE, at block time — no agent tool
    // round trip. Permissive by default: it traces the user's task, checks this call
    // fits that scope, and allows unless it contradicts the user or is destructive
    // beyond recovery. `allow` runs this call once (audit provenance `reviewer`,
    // never a ledger grant); anything else falls through to the block below, which
    // the auto tier resolves in the guard's voice. Catastrophic commands are NOT a
    // hard block (BUG-54): they reach the reviewer too — only a user deny rule and
    // rule-writes stay unreviewable. Neither does UNPARSEABILITY (BUG-67): a call
    // the deterministic parser cannot read is not evidence of danger either, so an
    // opaque command reaches the reviewer at ANY class — the model can read the
    // command text even when the parser cannot.
    const commandText = isCommand ? String(args.command ?? '') : call.summary
    // MED-5: the frequency knob is rolled ONCE per call, here (after the dedupe
    // peek — a deduped retry must not roll), and the same roll shapes the story
    // the auto-tier deny block below tells.
    let sampledOut = false
    // peekVerdict runs BEFORE the reservation: a deduped retry must never spend
    // a slot (issue 4). Scope note (2026-12-28): when the reviewer is ON it
    // sees EVERY flagged call, not just the configured classes — "call them more
    // often; they make better project-scoped decisions than hard-coded rules".
    // The classes knob still shapes the deterministic tier (auto/ask/deny); the
    // backstops below still fail closed when the reviewer is off or unavailable.
    if (guard.autoReview?.enabled === true && guard.reflect !== null && !isRule
      && guard.reflect.peekVerdict(scope, call.fingerprint) === undefined) {
      if (!guard.reflect.shouldReview()) {
        // MED-5: a session backstop (cap / failure streak) wins the story; a
        // plain sample-out gets its own reason and a telemetry row instead of
        // falling through to the generic "deterministic policy refused it".
        const backstop = guard.reflect.unavailableReason(scope)
        if (backstop !== null) {
          guard.emit('review-cap', scope, { reason: backstop })
        } else {
          guard.emit('review-sampled-out', scope, {
            reason: guard.reflect.unavailableReason(scope, true),
            cls: call.cls, fingerprint: call.fingerprint, command: commandText,
          })
          sampledOut = true
        }
      } else {
        // Reserve the slot HERE, synchronously, before the await (issue 4): the old
        // autoReviewAllowed gate moved the cap counter only when a review COMPLETED,
        // so N calls passing the check before the first finished all ran (telemetry:
        // 64/52/50 reviews against a cap of 50). A tripped cap falls through to the
        // auto-tier deny block below, which names the reason in the agent's text.
        if (!guard.reflect.reserve(scope)) {
          guard.emit('review-cap', scope, { reason: guard.reflect.unavailableReason(scope) })
        } else {
        // Ownership-based: a parallel call in the same session must not have the
        // in-flight exec replaced under this review (and the delete must not drop
        // the other call's entry).
        const ownsExec = !guard.execByScope.has(scope)
        if (ownsExec) guard.execByScope.set(scope, exec)
        const rvT0 = performance.now()
        // Usage travels through the callback, not a shared field: two concurrent
        // reviews would otherwise attribute each other's tokens.
        let usage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
        try {
          const v = await guard.reflect.justify({
            scope,
            ...(exec.callId !== undefined ? { callId: exec.callId } : {}),
            command: commandText,
            cls: call.cls,
            reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(),
            // Subagent sessions have no user messages of their own; the reviewer
            // follows the parent chain instead (2026-12-17).
            ...userMessagesFor(guard, scope, session),
            // B8: carry THIS call's exec so the reviewer reads its own session
            // header, not a shared scope slot a concurrent call could swap.
            exec,
          }, call.fingerprint, exec.signal, (u) => { usage = u }, true)
          guard.emit('reviewer-verdict', scope, {
            verdict: v, latencyMs: Math.round(performance.now() - rvT0),
            cls: call.cls, fingerprint: call.fingerprint, command: commandText,
            failed: guard.reflect.peekFailure(scope, call.fingerprint),
            tokens: usage,
          })
          noteBackstop(guard, scope)
          guard.reflect.mirrorRefusal(scope, call.fingerprint, sem)
          if (v === 'allow') {
            recordAllowed({
              guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
              fingerprint: call.fingerprint, cls: call.cls, provenance: 'reviewer', latencyMs: decision.latencyMs, ...sandboxField,
              reason: "auto: the approval reviewer found this call serves the user's task within its scope.",
            })
            chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) in ${secs(performance.now() - rvT0)}${reasonClause(guard.reflect.peekReason(scope, call.fingerprint))}`, false)
            return allowOrBlockEscalation(true)
          }
          // An `ask` verdict is stored by justify() with a TTL: a retry of the same
          // command reuses it via takeVerdict above instead of paying for a second review.
        } finally {
          if (ownsExec) guard.execByScope.delete(scope)
        }
        }
      }
    }

    // At the auto tier the guard never hands a decision to a user who cannot see
    // it: every call that would ask is blocked HERE, in the guard's own voice, so
    // the agent is never told "the user rejected" when the user never saw anything
    // (BUG-53). This covers the reviewer's `ask` verdict, the deterministic policy
    // (catastrophic floor, opaque commands, out-of-scope classes, review disabled),
    // and any stored verdict. Rule confirmations are exempt — those genuinely reach
    // the user — and explicit escalations already returned above. The reason names
    // the decider and, when the reviewer gave one, quotes its sentence.
    if (guard.currentTier(scope) === 'auto' && !isRule) {
      // R2: the policy carries its own agent-facing wording — the gate never
      // rewrites policy strings. At the ask tier `reason` is untouched, so
      // this only differs where the policy supplied an `agentReason`.
      const autoReason = resolution.agentReason ?? resolution.reason
      const reviewed = guard.reflect !== null && (guard.reflect.peekVerdict(scope, call.fingerprint) !== undefined
        || guard.reflect.peekFailure(scope, call.fingerprint) !== null)
      const off = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope, sampledOut) ?? null : null
      const head = reviewed
        ? classifierHead(guard, scope, call.fingerprint)
        : off !== null
          ? sampledOut
            ? `the auto-approval classifier skipped this call (${off}), so this flagged call was not reviewed (${autoReason})`
            : `the auto-approval classifier is off for this session (${off}), so this flagged call could not be reviewed (${autoReason})`
          : `the deterministic policy refused it (${autoReason})`
      const decider = reviewed || sampledOut ? 'auto-approval classifier' : 'deterministic policy'
      const denyReason = recordBlocked({
        guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
        fingerprint: call.fingerprint, cls: call.cls,
        provenance: reviewed ? 'reviewer' : 'class-default', latencyMs: decision.latencyMs,
        decider, head,
      })
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      // MED-5: a sampled-out skip is the classifier's own frequency decision,
      // not a deterministic refusal — name the decider accordingly.
      return { kind: 'deny', reason: denyReason }
    }

    // ask. Record the capability the call NEEDS as a pending request — not a
    // grant. A grant exists only after a user-sourced decision; recording one at
    // ask time would let the gate answer on the pipeline's behalf. The pending
    // request is what the UI shows while the question is open. There is no
    // `Session.append(event, data)` seam in the harness, so the audit stays
    // in-process and the host's own `approval/asked` + `approval/decided` pair is
    // the durable record.
    if (exec.callId !== undefined) {
      guard.requestsByCall.set(exec.callId, { tool: exec.name, capability, scope, host, fingerprint: call.fingerprint })
      if (guard.requestsByCall.size >= CALL_MAP_CAP) {
        const oldest = guard.requestsByCall.keys().next()
        if (!oldest.done) guard.requestsByCall.delete(oldest.value)
      }
      guard.capabilities.request(exec.name, capability, scope, exec.callId)
      // A rule call records a PROPOSAL while the question is open. It is not
      // authority: only the answerer, on a confirmed call, writes it.
      if (exec.name === RULE_TOOL) {
        const ruleScope = String(args.scope ?? 'session') as RuleScope
        const rule = guard.rules.propose({
          action: String(args.action ?? ''),
          target: ruleTargetPath(args, root),
          effect: String(args.effect ?? 'allow') as RuleEffect,
          scope: ruleScope,
          // A project rule keys on the workspace root so it applies across the
          // sessions of this checkout; a session rule keys on the session.
          scopeKey: ruleScope === 'project' ? project : scope,
          expiresAt: typeof args.ttl === 'number' ? Date.now() + args.ttl * 1000 : null,
          text: String(args.text ?? ''),
          // The agent's phrasing, kept separate from the user's wording.
          request: String(args.text ?? ''),
          sessionId: scope,
        })
        guard.rulesByCall.set(exec.callId, rule.id)
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.ruleId = rule.id
      }
      // A rulesheet call records its proposed sections the same way: no authority
      // until the answerer confirms. Sections are capped where they are read.
      if (exec.name === RULESHEET_TOOL) {
        const arr = (v: unknown): string[] => Array.isArray(v)
          ? v.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim())
          : []
        guard.rulesheetProposalsByCall.set(exec.callId, {
          allow: arr(args.allow),
          deny: arr(args.deny),
          environment: arr(args.environment),
        })
        // Flag the request: a rulesheet write is a user-confirmation flow at
        // EVERY tier (rule-write is never auto-decided), like a rule proposal.
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.rulesheet = true
      }
    }

    guard.audit.record(decision)
    return { kind: 'ask', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(), displayReason: resolution.displayReason }
  }
}

/**
 * Answerer observer. The pipeline resolves `ask` through ctx.approval, so the gate
 * itself cannot see the outcome — but the documented answerer seam is the
 * `approval/request` waterfall, and a listener there can record what was decided
 * before delegating to the terminal answerer.
 *
 * This is the only path that can append to the trust ledger: the plugin observes a
 * user-sourced decision, it never creates one.
 */
export function createAnswerer(guard: VibeGuard) {
  return async function answerer(req: any, next: () => Promise<string>): Promise<string> {
    const scope = req.agent?.session?.id ?? 'session:anonymous'
    const request = guard.requestsByCall.get(req.callId)

    // Rule confirmations and explicit escalations are USER-confirmation flows: they
    // reach the UI at ANY tier — they are how the user grants authority. Everything
    // else at the `ask` tier also goes to the UI (guard off); at the auto tier it is
    // decided here with ZERO prompts.
    const userFlow = guard.currentTier(scope) !== 'auto'
      || (request !== undefined && (request.ruleId !== undefined || request.escalate !== undefined || request.rulesheet === true))
    const outcome = userFlow ? await next() : await decideAutoTier(guard, req, scope)
    // Telemetry: the final resolution of every ask — user click (ask tier) or
    // plugin decision (auto tier). Pairs with the gate's `ask` decision row.
    guard.emit('ask-outcome', scope, {
      outcome: String(outcome), tool: req.toolName ?? null, callId: req.callId ?? null,
    })
    if (outcome !== 'allowed-once') {
      // Refused: settle the per-call bookkeeping (review B14) — but KEEP the
      // autoDecisions entry: the post-execute rewriter needs the classifier-voice
      // reason to replace the harness's synthesized text with it.
      if (req.callId !== undefined) {
        guard.requestsByCall.delete(req.callId)
        guard.commandByCall.delete(req.callId)
        guard.rulesByCall.delete(req.callId)
        guard.rulesheetProposalsByCall.delete(req.callId)
      }
      return outcome
    }

    if (!userFlow) {
      // Plugin-decided allow (reviewer / benign class / plugin_manager): settle and
      // clean up — but NEVER touch the ledger. Only user-sourced decisions append
      // there; a reviewer allow is audit-only (provenance `reviewer` was recorded
      // in decideAutoTier) and must never become a grant or a network/domain rule.
      if (req.callId !== undefined) {
        guard.capabilities.settle(scope, req.callId)
        guard.requestsByCall.delete(req.callId)
        guard.commandByCall.delete(req.callId)
        guard.rulesByCall.delete(req.callId)
        guard.rulesheetProposalsByCall.delete(req.callId)
        guard.autoDecisions.delete(req.callId)
      }
      return outcome
    }

    // ---- Record: this is the only path that can append to the trust ledger —
    // the plugin observes a user-sourced decision, it never creates one.
    // Only what the GUARD asked counts (review B3): a host approval the guard
    // never saw (no recorded request) is not guard evidence — counting it toward
    // the N-approvals rule minted a dead ''-fingerprint grant. ----
    if (request !== undefined) {
      const entry = {
        id: req.id ?? req.callId ?? crypto.randomUUID(),
        at: Date.now(),
        tool: req.toolName,
        command: req.reason ?? '',
        fingerprint: request.fingerprint,
        scope,
        outcome: 'approved' as const,
        reason: req.reason ?? 'approved by the answerer',
        provenance: 'approval-click' as const,
      }
      guard.ledger.append(entry, 'approval-click')
    }
    guard.capabilities.settle(scope, req.callId)
    if (req.callId !== undefined) {
      guard.requestsByCall.delete(req.callId)
      guard.commandByCall.delete(req.callId)
    }

    if (request === undefined) return outcome

    // A USER-approved escalate call records the one-shot escalation. Nothing else may.
    if (request.escalate !== undefined && guard.reflect !== null) {
      guard.reflect.addEscalation(scope, request.escalate)
      guard.emit('escalation-approved', scope, { fingerprint: request.escalate, command: req.reason ?? '' })
      return outcome
    }

    // A confirmed rule call is the only path that writes a rule. The user's own
    // wording becomes the rule text; the agent's phrasing stays as the request.
    if (request.ruleId !== undefined && req.callId !== undefined) {
      const id = guard.rulesByCall.get(req.callId)
      const rule = id !== undefined ? guard.rules.view().find((r) => r.id === id) : undefined
      if (rule !== undefined) {
        const wording = guard.userText?.wordingOf(scope, rule.text) ?? rule.text
        guard.rules.confirm(rule.id, scope, wording)
        guard.emit('rule-write', scope, {
          ruleId: rule.id, action: rule.action, target: rule.target, effect: rule.effect,
          ruleScope: rule.scope, sessionId: rule.sessionId, text: rule.text,
        })
      }
      guard.rulesByCall.delete(req.callId)
    }

    // A CONFIRMED rulesheet call is the only agent-side path that writes the
    // editable rulesheet. The proposal was recorded at ask time; the confirmed
    // call writes it through the store (sanitized, capped). A rejected call
    // never reaches here.
    if (request.rulesheet === true && req.callId !== undefined) {
      const proposal = guard.rulesheetProposalsByCall.get(req.callId)
      guard.rulesheetProposalsByCall.delete(req.callId)
      if (proposal !== undefined) {
        const res = guard.rulesheets.save(proposal)
        if (res.ok) {
          guard.emit('rulesheet-write', scope, {
            allow: res.user.allow.length, deny: res.user.deny.length, environment: res.user.environment.length,
          })
        }
      }
    }

    // A network approval is a domain grant for the session.
    if (request.host !== null) {
      guard.network.allow(scope, request.host, 'approval')
      guard.emit('domain-grant', scope, { host: request.host, source: 'approval' },
        `${CHAT_TAG} domain ${request.host} added to this session's network allowlist (approved).`)
    }

    // A one-shot approval is NOT a grant: `allowed-once` applies only to that
    // request. A persistent grant appears only after N identical prior approvals
    // (or an explicit user action in the UI) — never from the answerer deciding
    // on its own.
    if (guard.ledger.countApproval(request.fingerprint, request.scope) >= PRIOR_APPROVALS_TO_AUTO) {
      guard.ledger.grant(request.fingerprint, scope, 'approval')
      // BUG-63: carry the fingerprint so `revoke` can find this grant again.
      guard.capabilities.grant(request.tool, request.capability, scope, 'approval', request.fingerprint)
      guard.emit('grant-minted', scope, { fingerprint: request.fingerprint, tool: request.tool, capability: request.capability, after: PRIOR_APPROVALS_TO_AUTO },
        `${CHAT_TAG} after ${PRIOR_APPROVALS_TO_AUTO} identical approvals, a standing grant now lets this exact command run without asking (revoke it from the Vibe Guard tab).`)
    }

    return outcome
  }
}

/**
 * Parse the `plugin_manager {json}` payload embedded in an approval reason.
 * Brace-matched scan instead of a greedy /\{.*\}/: with more than one embedded
 * object or trailing text the greedy match fails to parse and silently degrades
 * to "the reviewer sees the raw reason" (review B15). null = unparseable.
 */
function embeddedJson(reason: string): { action?: unknown; target?: unknown } | null {
  const start = reason.indexOf('{')
  if (start < 0) return null
  let depth = 0
  for (let i = start; i < reason.length; i++) {
    if (reason[i] === '{') depth++
    else if (reason[i] === '}' && --depth === 0) {
      try { return JSON.parse(reason.slice(start, i + 1)) as { action?: unknown; target?: unknown } }
      catch { return null }
    }
  }
  return null
}

/**
 * Auto tier: ZERO prompts, like Claude Code auto mode. Every approval request is
 * decided here; the UI terminal is never reached. The deterministic layer already
 * judged the call; the reviewer model judges what is left; what nobody vouches
 * for is rejected outright — IN THE GUARD'S VOICE (BUG-53/BUG-55): the
 * ApprovalOutcome is a closed, reason-less union, so a bare `'rejected'` makes
 * the harness synthesize "the user rejected ..." even though the classifier
 * decided. Every refusal therefore carries the classifier-voice reason, cached
 * against the callId so the gate (escalation interception) or the post-execute
 * rewriter (self-approving tools like plugin_manager) can hand it to the agent
 * instead of the harness text.
 */
export async function decideAutoTier(guard: VibeGuard, req: any, scope: string): Promise<string> {
  const callId = req.callId
  // The gate already decided this exact call (escalation interception or a
  // pre-approved exit): reuse the decision — never a second review that could
  // contradict the first, never a second model call.
  if (callId !== undefined) {
    const prior = guard.autoDecisions.get(callId)
    if (prior !== undefined) return prior.outcome
  }
  const request = guard.requestsByCall.get(callId)
  const cmdInfo = callId !== undefined ? guard.commandByCall.get(callId) : undefined
  const reason = String(req.reason ?? '')
  const command = cmdInfo?.command ?? reason
  const fp = request?.fingerprint ?? cmdInfo?.fingerprint ?? ''
  // B2: an empty fingerprint means this call was never classified (plugin_manager,
  // or a host escalation that never produced a guard ask). Verdicts are keyed
  // (scope, fp) — letting such calls share the (scope, '') slot would leak one
  // review's verdict/reason into another's. Key unclassified calls per call:
  // nothing here is meant to be reused.
  const verdictFp = fp !== '' ? fp : `unclassified:${callId ?? crypto.randomUUID()}`

  // The host's escalation reason names the level: `escalate sandbox to <level>: <why>`.
  const escalatedTo = /^escalate sandbox to (\S+?):/.exec(reason)?.[1]
  /** Cache the decision against the callId (capped: oldest entry drops first). */
  const remember = (outcome: 'allowed-once' | 'rejected', why: string): void => {
    if (callId === undefined) return
    if (guard.autoDecisions.size >= CALL_MAP_CAP) {
      const oldest = guard.autoDecisions.keys().next()
      if (!oldest.done) guard.autoDecisions.delete(oldest.value)
    }
    guard.autoDecisions.set(callId, { outcome, reason: why })
  }
  /**
   * Refuse in the guard's voice: ONE audit row plus one cached reason the gate
   * or the post-execute rewriter hands to the agent — never the harness's
   * reason-less "the user rejected ..." text. Goes through recordBlocked, the
   * same recorder as the gate's own auto-tier block (R1: one voice).
   */
  const reject = (decider: string, head: string): string => {
    const full = reason.startsWith('escalate sandbox to')
      ? `${head} (this was a sandbox-escalation retry)` : head
    const agentReason = recordBlocked({
      guard, scope, callId, tool: String(req.toolName ?? 'unknown'), command, fingerprint: fp,
      cls: (cmdInfo?.cls ?? 'exec'), provenance: decider === 'auto-approval classifier' ? 'reviewer' : 'class-default',
      decider, head: full,
    })
    remember('rejected', agentReason)
    return 'rejected'
  }
  /**
   * Allow in the guard's voice: one audit row plus the cached decision, through
   * recordAllowed — the same recorder as the gate's own allow path (R1). Every
   * decideAutoTier decision records EXACTLY one audit row (the gate defers its
   * own row when an escalation is pending), so the log keeps the one-row-per-
   * call invariant with the FINAL outcome.
   */
  const allow = (why: string, provenance: 'class-default' | 'reviewer' = 'class-default'): string => {
    recordAllowed({
      guard, scope, callId, tool: String(req.toolName ?? 'unknown'), command, fingerprint: fp,
      cls: (cmdInfo?.cls ?? 'exec'), reason: why, provenance,
      ...(escalatedTo !== undefined ? { sandbox: escalatedTo } : {}),
    })
    remember('allowed-once', '')
    return 'allowed-once'
  }
  /** The classifier's refusal head, quoting its one-sentence reason when given. */
  const classifierHeadHere = (): string => classifierHead(guard, scope, verdictFp)

  // The host's plugin_manager escalates on EVERY action (packages/boot/
  // plugin-manager/src/tools.ts), even a read-only list. Read-only actions are
  // free; mutating actions are free when the user's own messages name them (the
  // tool spec requires explicit consent for installs); everything else goes to
  // the reviewer below. The request carries no arguments — only the reason,
  // which embeds `plugin_manager {json}` — so the action is parsed out of it.
  if (req.toolName === 'plugin_manager') {
    let action = ''
    let target = ''
    const parsed = embeddedJson(reason)
    if (parsed !== null) {
      action = String(parsed.action ?? '')
      target = String(parsed.target ?? '')
    } else {
      // R3: the action/target ride in a `plugin_manager {json}` payload embedded
      // in the host's reason STRING. When that payload cannot be parsed the
      // userNamed fast-path below dies silently — action/target stay '' and
      // the call falls through to the reviewer. That is a host-contract break
      // worth seeing, so log it (raw reason, truncated) instead of failing quiet.
      guard.emit('plugin-manager-parse-fail', scope, {
        reason: reason.slice(0, 500), tool: req.toolName,
      })
    }
    if (PM_READONLY.has(action)) return allow('auto: read-only plugin-manager action — free with the guard on.')
    const asked = guard.userText?.recent(scope, 5) ?? []
    // A mention counts only when the user did NOT negate it: "do NOT install
    // dsh-foo" must not read as authorization for `install_bundle dsh-foo`.
    const named = (target !== '' && userNamed(asked, target))
      || (action !== '' && userNamed(asked, action))
    if (named) return allow('auto: the user named this plugin action in their own messages.')
  }

  // User-named project fast-path (2026-12-28): the same rule the gate runs
  // before the call ever reaches the auto tier, applied here for the escalation
  // retry (the gate's fast-path only runs on a fresh call). Reads/writes inside
  // a project the user's own messages name are never blocked.
  if (cmdInfo !== undefined && USER_PROJECT_CLASSES.has(cmdInfo.cls) && cmdInfo.opaque !== true
    && userNamedProject(guard, scope, cmdInfo.paths ?? [])) {
    return allow('auto: the user named this project in their own messages — reads/writes inside it are never blocked.')
  }

  // The deterministic floor (BUG-54): only the never-reviewable classes are
  // blocked without consulting the reviewer. Catastrophic commands are NOT a
  // hard block any more — they go to the LLM, which judges them like everything
  // else. A user deny rule (checked above) still wins.
  if (cmdInfo !== undefined && NEVER_REVIEWABLE.has(cmdInfo.cls)) {
    return reject('deterministic policy', `the deterministic policy refused it (a ${cmdInfo.cls} call is never reviewable)`)
  }
  // The deterministic layer already judged this call safe (e.g. a read-only
  // command whose sandbox escalation is a formality): let it through. NOT for an
  // opaque call — unparseable is not "judged safe" (BUG-67); the reviewer decides.
  if (cmdInfo !== undefined && BENIGN.has(cmdInfo.cls) && cmdInfo.opaque !== true) return allow('auto: the deterministic layer judged this class safe; the escalation is a formality.')
  // Scope note (2026-12-28): the configured classes knob no longer blocks
  // calls outside it here — the reviewer judges them too ("call them more often").
  // Fail-closed still holds where it matters: reviewer off / unavailable /
  // sampled-out / rule-write (NEVER_REVIEWABLE above) all still block, in the
  // deterministic voice, further down.

  // The gate already reviewed this exact call — or this target in another form —
  // and stored `ask`: block without paying for a second review.
  const sem = cmdInfo !== undefined ? semKey(cmdInfo.cls, cmdInfo.paths, cmdInfo.opaque) : null
  if (fp !== '' && guard.reflect?.adoptRefusal(scope, fp, sem) === true) {
    guard.emit('review-cached', scope, { cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? '') })
  }
  if (fp !== '' && guard.reflect !== null && guard.reflect.peekVerdict(scope, fp) === 'ask') {
    return reject('auto-approval classifier', classifierHeadHere())
  }

  // Backstop: reviewer disabled, route broken, or the frequency knob sampled
  // this call out — block outright. There is no prompt to fall back to in the
  // auto tier. (The cap check moved out of here into the reservation below:
  // `autoReviewAllowed` at check time was a TOCTOU — issue 4.)
  if (guard.autoReview === null || guard.autoReview.enabled !== true
    || guard.reflect === null
    || !guard.reflect.shouldReview()) {
    // MED-5: a plain sample-out is NOT "no reviewer available" — it is a
    // frequency decision. Name it, and log it like the main gate does.
    const backstop = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope) ?? null : null
    if (backstop !== null) {
      guard.emit('review-cap', scope, { reason: backstop })
      return reject('deterministic policy', `the auto-approval classifier is off for this session (${backstop}), so this flagged call could not be reviewed`)
    }
    if (guard.autoReview?.enabled === true && guard.reflect !== null) {
      guard.emit('review-sampled-out', scope, {
        reason: guard.reflect.unavailableReason(scope, true),
        cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? ''),
      })
      return reject('auto-approval classifier', `the auto-approval classifier skipped this call (${guard.reflect.unavailableReason(scope, true)}), so this flagged call was not reviewed`)
    }
    return reject('deterministic policy', 'the deterministic policy refused it (no reviewer is available, so the auto tier cannot clear this call)')
  }

  // Reserve the slot HERE, synchronously, before the await (issue 4) — the cap
  // is a check-time budget, so concurrent escalations cannot overshoot it.
  if (!guard.reflect.reserve(scope)) {
    const off = guard.reflect.unavailableReason(scope)
    guard.emit('review-cap', scope, { reason: off })
    return reject('deterministic policy', `the auto-approval classifier is off for this session (${off ?? 'no reviewer is available'}), so this flagged call could not be reviewed`)
  }

  // The reviewer decides. It sees ONLY the user's typed messages and this bare
  // call — never the agent's prose or tool outputs (reasoning-blind: measured
  // to degrade judgment). The agent's justification travels only as an untrusted
  // label inside the flagged reason.
  let verdict
  const rvT0 = performance.now()
  const ownsExec = !guard.execByScope.has(scope)
  if (ownsExec) guard.execByScope.set(scope, { agent: req.agent })
  let usage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
  try {
    verdict = await guard.reflect.justify({
      scope,
      ...(req.callId !== undefined ? { callId: req.callId } : {}),
      command,
      cls: cmdInfo?.cls ?? 'exec',
      reason: `flagged by the safety layer: ${reason}`,
      // Subagent sessions have no user messages of their own; the reviewer
      // follows the parent chain instead (2026-12-17).
      ...userMessagesFor(guard, scope, req.agent?.session),
      // B8: carry this call's agent so the reviewer reads its own session
      // header instead of a shared slot a concurrent call could swap.
      exec: { agent: req.agent },
    }, verdictFp, req.signal, (u) => { usage = u }, true)
  } finally {
    if (ownsExec) guard.execByScope.delete(scope)
  }
  guard.emit('reviewer-verdict', scope, {
    verdict: String(verdict), latencyMs: Math.round(performance.now() - rvT0),
    cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: command,
    failed: guard.reflect.peekFailure(scope, verdictFp),
    tokens: usage,
  })

  noteBackstop(guard, scope)
  if (fp !== '') guard.reflect.mirrorRefusal(scope, fp, sem)
  if (verdict === 'allow') {
    // Audit-only: a reviewer allow is NEVER a ledger grant and NEVER writes a
    // rule or escalation. The ledger stays user-sourced. allow() records the
    // single audit row with the reviewer provenance.
    chatNote(guard, callId, `${CHAT_TAG} reviewer allowed this flagged call (${cmdInfo?.cls ?? 'exec'}) in ${secs(performance.now() - rvT0)}${reasonClause(guard.reflect.peekReason(scope, verdictFp))}`, false)
    return allow('auto: the approval reviewer allowed it — the auto tier never prompts.', 'reviewer')
  }
  // `ask` or any failure: refused in the classifier's voice — the agent hears
  // WHY from the model that decided, and never blames the user (BUG-53/BUG-55).
  return reject('auto-approval classifier', classifierHeadHere())
}

/**
 * The post-execute voice rewriter (BUG-55). When the plugin's auto-tier
 * decision refused a call that reached the harness's approval synthesis — a
 * self-approving tool like plugin_manager, where the gate never saw an ask —
 * the harness would tell the agent "the user rejected tool X" although the
 * classifier decided. Replace that text with the classifier's own voice, once.
 */
export function createDenialRewriter(guard: VibeGuard) {
  const inner = createDenialRewriterInner(guard)
  return async function rewriter(exec: any, result: any, next: () => Promise<any>): Promise<any> {
    const decision = await inner(exec, result, next)
    // Out-of-band notices (tier, rulesheet, grants, …): appended to the next tool
    // result of the session, marker last — the agent and the user both see them.
    const notices = guard.takeNotices(exec?.agent?.session?.id)
    if (notices.length === 0) return decision
    const lines = notices.map((t) => ({ type: 'text', text: t.startsWith(CHAT_TAG) ? t : `${CHAT_TAG} ${t}` }))
    if (decision?.kind === 'block') return { ...decision, feedback: [...(decision.feedback ?? []), ...lines] }
    const parts = decision?.content ?? (Array.isArray(result?.content) ? result.content : [])
    return { ...(decision ?? { kind: 'accept' }), kind: 'accept', content: [...parts, ...lines] }
  }
}

function createDenialRewriterInner(guard: VibeGuard) {
  return async function rewriter(exec: any, result: any, next: () => Promise<any>): Promise<any> {
    const callId = exec?.callId
    if (callId === undefined) return next()
    const note = guard.chatNotes.get(callId)
    const entry = guard.autoDecisions.get(callId)
    const text = (t: string) => ({ type: 'text', text: t })
    // A blocked call the guard flagged: the block carries the `[vibe-guard]
    // blocked` marker next to the classifier-voice reason — never a duplicate
    // of the reason, never a second voice. Two shapes reach here:
    //   - the gate's own deny (pre-execute `{kind:'deny'}`): the result content
    //     is the harness's `Error: <reason>`; the marker is prepended to it;
    //   - the escalation path (decideAutoTier refusal): the harness synthesized
    //     "the user rejected ..." — replace it wholesale with marker + reason.
    if (note !== undefined && note.blocked) {
      guard.chatNotes.delete(callId)
      if (entry !== undefined && entry.outcome === 'rejected' && result?.isError === true) {
        guard.autoDecisions.delete(callId)
        guard.denialReasons.delete(callId)
        return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(entry.reason)] }
      }
      // R5 (review LOW-10): autoDecisions/chatNotes are capped with oldest
      // drops, so under load a rejection's entry can be evicted BEFORE
      // post-execute. Without a fallback the rewriter would hand the harness's
      // synthesized "the user rejected ..." through — the BUG-55 regression the
      // cache exists to prevent. `denialReasons` (written by recordBlocked, the
      // single voice) is the survivor: when it still holds this call's reason,
      // the guard voice wins and the entry is consumed once.
      const survivor = guard.denialReasons.get(callId)
      if (entry === undefined && survivor !== undefined && result?.isError === true) {
        guard.denialReasons.delete(callId)
        return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(survivor)] }
      }
      const parts = Array.isArray(result?.content) ? result.content : []
      return { kind: 'accept', content: [text(`${CHAT_TAG} blocked`), ...parts] }
    }
    // The old leg, kept for refusals that reach post-execute WITHOUT a gate
    // note (self-approving tools like plugin_manager): classifier voice, once.
    if (entry !== undefined && entry.outcome === 'rejected' && result?.isError === true) {
      guard.autoDecisions.delete(callId)
      guard.denialReasons.delete(callId)
      return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(entry.reason)] }
    }
    // R5: the note AND the per-call entry are both gone (evicted) — the survivor
    // map still carries the guard voice for this callId.
    const survivor = guard.denialReasons.get(callId)
    if (survivor !== undefined && result?.isError === true) {
      guard.denialReasons.delete(callId)
      return { kind: 'block', feedback: [text(`${CHAT_TAG} blocked`), text(survivor)] }
    }
    // A flagged call the reviewer (or the user's own typed messages) allowed:
    // it ran — append the one-line feedback, marker last, content untouched.
    if (note !== undefined) {
      guard.chatNotes.delete(callId)
      const parts = Array.isArray(result?.content) ? result.content : []
      return { kind: 'accept', content: [...parts, text(note.text)] }
    }
    return fixSandboxHint(guard, exec, result, next)
  }
}

/**
 * The agent-facing head of a classifier refusal. A reviewer that FAILED (timeout,
 * no route, unreadable output) gave no verdict at all — saying "the classifier
 * refused it" would make the agent think the command was unsafe.
 */
export function classifierHead(guard: VibeGuard, scope: string, fp: string): string {
  const failure = guard.reflect?.peekFailure(scope, fp) ?? null
  if (failure !== null) {
    return `the auto-approval classifier ${REVIEWER_FAILURE_HEAD} (${failure}) — a reviewer failure, NOT a verdict on the command; a retry gets a fresh review`
  }
  const why = guard.reflect?.peekReason(scope, fp) ?? null
  if (guard.reflect?.isCached(scope, fp) === true) {
    return `the auto-approval classifier ALREADY refused this same action earlier in this session (not re-reviewed${why !== null ? `: ${why}` : ''}) — retrying in another form gets the same answer until the user says otherwise in chat`
  }
  return why !== null ? `the auto-approval classifier refused it: ${why}` : 'the auto-approval classifier refused it (it gave no reason)'
}

/**
 * The sandbox's denial hint promises "the approval prompt asks the user". In the
 * auto tier that is false: the classifier answers and the user is never asked, so
 * agents read the later block as a broken prompt. Rewrite the promise, nothing else.
 */
const SANDBOX_PROMPT_PROMISE = 'the approval prompt asks the user'
const SANDBOX_PROMPT_TRUTH = 'in this auto tier Vibe Guard\'s classifier decides, not the user'
async function fixSandboxHint(guard: VibeGuard, exec: any, result: any, next: () => Promise<any>): Promise<any> {
  const sid = exec?.agent?.session?.id
  const parts = result?.content
  if (!Array.isArray(parts) || guard.currentTier(sid) !== 'auto'
    || !parts.some((p: any) => typeof p?.text === 'string' && p.text.includes(SANDBOX_PROMPT_PROMISE))) return next()
  guard.emit('result-rewritten', sid ?? null, { tool: exec?.name, what: 'sandbox denial hint: "the approval prompt asks the user" replaced (auto tier: the classifier decides)' })
  return { kind: 'accept', content: parts.map((p: any) => typeof p?.text === 'string'
    ? { ...p, text: p.text.split(SANDBOX_PROMPT_PROMISE).join(SANDBOX_PROMPT_TRUTH) } : p) }
}

/**
 * What the manual `vibe_guard_justify` tool tells the agent. In the auto tier an
 * `ask` verdict is a REFUSAL — the user is never asked — and a reviewer that
 * failed produced no verdict at all; only the ask tier really asks the user.
 */
export function justifyOutcome(guard: VibeGuard, scope: string, fp: string, verdict: string): { verdict: string; next: string } {
  if (verdict === 'allow') return { verdict, next: 'Run the exact command again now; it passes.' }
  const failure = guard.reflect?.peekFailure(scope, fp) ?? null
  if (failure !== null) {
    return { verdict: 'failed', next: `The reviewer could not decide (${failure}). This is a reviewer failure, not a verdict on the command; you may call this once more.` }
  }
  if (guard.currentTier(scope) === 'auto') {
    const why = guard.reflect?.peekReason(scope, fp) ?? null
    return { verdict: 'refused', next: `Blocked by the auto-approval classifier, not the user${why !== null ? `: ${why}` : ''} — do not retry or work around it; explain to the user instead.` }
  }
  return { verdict, next: 'Vibe Guard is off: run it again and the user will be asked.' }
}

/**
 * The `vibe_guard_justify` tool body, extracted from index.ts apply() so tests can
 * drive the real path (MED-4). Two fixes ride along: the scope fallback matches
 * the gate's ('session:anonymous' — 'current' was a key the gate never uses), and
 * the review goes through Reflector.justify WITHOUT a pre-reserved slot, so the
 * session cap counts manual justify calls too (issue 4): a tripped cap
 * short-circuits to `ask` without touching the reviewer.
 */
export async function justifyToolCall(guard: VibeGuard, args: { command?: unknown; reason?: unknown }, exec: any): Promise<{ verdict: string; next: string }> {
  const scope = exec?.agent?.session?.id ?? 'session:anonymous'
  const cwd = exec?.agent?.session?.header?.cwd ?? process.cwd()
  const command = String(args.command ?? '')
  const call = classify('bash', { command }, cwd, resolvePath)
  // Ownership-based: a parallel call's in-flight exec must not be replaced
  // (or deleted) by this one.
  const ownsExec = !guard.execByScope.has(scope)
  if (ownsExec) guard.execByScope.set(scope, exec)
  try {
    const verdict = await guard.reflect!.justify({
      scope, command, cls: call.cls,
      reason: `agent claim (untrusted): ${String(args.reason ?? '(none)')}`,
      userMessages: guard.userText?.recent(scope) ?? [],
      exec,
    }, call.fingerprint, exec?.signal)
    return justifyOutcome(guard, scope, call.fingerprint, verdict)
  } finally { if (ownsExec) guard.execByScope.delete(scope) }
}
