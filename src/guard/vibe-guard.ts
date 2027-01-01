/**
 * The policy core. Plain classes, no cordis dependency — the plugin entry
 * (src/plugin/) is the only file that touches the harness runtime, so the
 * decision path can be driven against the real tools pipeline in tests.
 *
 * @module dsh-vibe-guard/guard
 */

import { Policy, DEFAULT_TABLE, type ClassTable } from '../policy/index.ts'
import { TrustLedger } from '../ledger.ts'
import { NetworkGate } from '../network.ts'
import type { Reflector } from '../reflect/index.ts'
import { CapabilityRegistry, type Capability } from '../capabilities.ts'
import { SECRET_PREFIXES, type ClassifiedCall } from '../classifier/index.ts'
import { Audit } from '../audit.ts'
import { RuleStore } from '../rules.ts'
import { RulesheetStore } from '../rulesheet-store.ts'
import type { UserTextTracker } from '../user-text.ts'
import type { Trajectory } from '../trajectory.ts'
import { logWarn } from '../log.ts'
import type { VibeGuardView } from './vibe-guard-view.ts'
import { NoticeBoard } from './notice-board.ts'
import { UngatedObserver } from './ungated-observer.ts'
import { isMemoryWrite } from './memory-write-check.ts'
import { TierSelection } from './tier-selection.ts'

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
  telemetry: import('../telemetry/telemetry.ts').Telemetry | null = null
  /**
   * Trajectory sink (trajectory.ts): the same decisions and events written into
   * the dsh session log as ignorable plugin records. Null = off (tests, hosts
   * without the API). Never affects a decision.
   */
  trajectory: Trajectory | null = null
  /** Out-of-band notices (tier, rulesheet, grants, …) for the agent and the user. */
  private readonly board = new NoticeBoard()
  private readonly ungated = new UngatedObserver()
  private readonly tiers = new TierSelection()
  /**
   * callId → what the gate knows about the call that a decision row cannot carry on its own:
   * the harness tool it really was (`apply_patch` → `write`) and every path it touches (R13).
   * Merged into the row by the audit sink, so every site that records a decision gets it.
   */
  readonly callMeta = new Map<string, { aliasOf?: string; paths?: string[] }>()
  /** Sessions already told the guard is inert for them (once each). */
  readonly inertNoted = new Set<string>()
  /** Sessions already told their reviewer backstop tripped (once each). */
  readonly backstopNoted = new Set<string>()

  /** sessionId → one-line notices waiting for the next tool result of that session. */
  get notices(): Map<string, string[]> {
    return this.board.notices
  }

  /**
   * ONE emit for every lifecycle/state event: telemetry row + trajectory record.
   * Both sinks are fail-safe. `notice` additionally queues a visible line for the
   * session's next tool result (use for changes the agent must know about).
   */
  emit(kind: string, scope: string | null, detail: Record<string, unknown> = {}, notice?: string): void {
    try { this.telemetry?.event(kind, scope, detail) } catch (e) { logWarn('telemetry', `event "${kind}" failed`, e) }
    try {
      if (scope === null || scope === '' || scope === 'current') this.recordGlobalEvent(kind, detail)
      else this.trajectory?.record('event', scope, { kind, ...detail })
    } catch (e) { logWarn('trajectory', `event "${kind}" failed`, e) }
    if (notice !== undefined && scope !== null && scope !== '' && scope !== 'current') this.notify(scope, notice)
  }

  /**
   * Session-less (UI rulesheet edit, startup, a tier pick before a session exists):
   * no single session log owns it, so write it into the most recent sessions that
   * are listening for global notices — otherwise it exists in telemetry only.
   * Every other listening session gets it at its next user message (catchUpGlobalEvents, R24).
   */
  private recordGlobalEvent(kind: string, detail: Record<string, unknown>): void {
    const { id, targets } = this.board.queueGlobalEvent(kind, detail)
    if (targets.length === 0) this.trajectory?.record('event', null, { kind, ...detail, global: true })
    for (const t of targets) { this.trajectory?.record('event', t, { kind, ...detail, global: true }); this.board.markEventSeen(t, id) }
  }

  /** Queue one visible line for a session's next tool result. */
  notify(scope: string, text: string): void {
    this.board.notify(scope, text)
  }

  /** Notices queued for a session (own + global it has not seen) that no tool result has carried yet. */
  pendingNoticeCount(scope: string): number {
    return this.board.pendingNoticeCount(scope)
  }

  /**
   * A new user message arrived while notices are still waiting (the previous turn
   * made no tool call): write them into the trajectory as `notices-undelivered`
   * so the log shows what the chat has not shown yet. They stay queued — the next
   * tool result still carries them.
   */
  flushPendingNotices(scope: string): void {
    const texts = this.board.undeliveredTextsIfNew(scope)
    if (texts === null) return
    try { this.telemetry?.event('notices-undelivered', scope, { count: texts.length, notices: texts }) } catch (e) { logWarn('telemetry', 'notices-undelivered failed', e) }
    try { this.trajectory?.record('event', scope, { kind: 'notices-undelivered', count: texts.length, notices: texts }) } catch (e) { logWarn('trajectory', 'notices-undelivered failed', e) }
  }

  /**
   * Write the session-less events this session's log missed (it was not among the 20 most
   * recent listeners when they fired) into its trajectory, marked `late`. A session only gets
   * events from after it started listening.
   */
  catchUpGlobalEvents(scope: string): void {
    for (const e of this.board.takeMissedGlobalEvents(scope)) {
      try { this.trajectory?.record('event', scope, { kind: e.kind, ...e.detail, global: true, late: true, eventAt: e.at }) } catch (err) { logWarn('trajectory', `late event "${e.kind}" failed`, err) }
    }
  }

  /**
   * An ungated tool call (web_fetch, mcp__*, send_message, …): the guard does not decide these, but
   * the user must still be able to see that they ran (R15). Rate-limited by UngatedObserver.
   * Events, not decision rows: they must not crowd the decision log.
   */
  observeUngated(scope: string, tool: string, args: unknown, now = Date.now()): void {
    try {
      const record = this.ungated.observe(scope, tool, args, now)
      if (record !== null) this.emit('ungated', scope, { ...record })
    } catch (e) { logWarn('guard', 'ungated observe failed', e) }
  }

  /** Queue one line for EVERY session, shown on each session's next tool result. */
  notifyAll(text: string): void {
    this.board.notifyAll(text)
  }

  /** A session starts listening for global notices from now on (called on its first user message). */
  touchSession(scope: string): void {
    this.board.touchSession(scope)
  }

  /** Drain this session's queue plus the global notices it has not seen (consumed once). */
  takeNotices(scope: string | undefined): string[] {
    return this.board.takeNotices(scope)
  }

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
  /** Re-run memory-root discovery (wired by plugin/memory-roots.ts). Called on a miss, rate-limited. */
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

  /** True when this call is a memory write; see memory-write-check.ts. */
  isMemoryWrite(call: ClassifiedCall, root?: string): boolean {
    return isMemoryWrite(call, this.memoryRoots, root)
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

  /** Apply a tier for one session, or as the default; see TierSelection.apply. */
  applyTier(tier: 'auto' | 'ask', sessionId?: string): VibeGuardView {
    this.tiers.apply(tier, sessionId)
    return this.view(sessionId ?? 'current')
  }

  currentTier(sessionId?: string): 'auto' | 'ask' {
    return this.tiers.current(sessionId)
  }
}
