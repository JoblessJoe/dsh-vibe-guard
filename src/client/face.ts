/**
 * Client face of the host `vibeGuard` service.
 *
 * The host half (src/index.ts, written separately) owns the ledger, the
 * classifier and the two real knobs. The client never reimplements policy: it
 * reads the published view and asks the host to move the knobs.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'

/** One outcome tier. Aligned with the host (src/tier.ts): the `deny` tier is
 *  gone — the route rejects it, so the client never offers it. A ledger entry
 *  may still CARRY `outcome: 'deny'` from before the tier was removed (the
 *  type below keeps it for the historical rows). */
export type Tier = 'auto' | 'ask'

/** One recorded decision (append-only, agent-unwritable on the host). */
export interface LedgerEntry {
  id: string
  at: number
  tool: string
  command: string
  /** Normalized command AST + resolved target — what a grant is keyed on. */
  fingerprint: string
  /** Why this decision was made. */
  reason: string
  outcome: Tier | 'deny' | 'approved' | 'rejected'
  /** Where the rule came from: settings, user grant, deny-list, approval. */
  provenance: string
}

/** One classifier decision, including the auto-passes the ledger does not show. */
export interface DecisionEntry extends LedgerEntry {
  session: string
  cls: string
}

export interface CapabilityGrant {
  tool: string
  capability: { kind: string; target: string | null }
  scope: string
  grantedAt: number
  expiresAt: number | null
  source: 'user' | 'approval'
}

export interface PendingRequest {
  tool: string
  capability: { kind: string; target: string | null }
  scope: string
  at: number
}

export interface Grant {
  fingerprint: string
  scope: string
  /** null = no expiry. */
  expiresAt: number | null
  source: 'user' | 'approval'
}

/** One user rule. `confirmed` is false while the call is only a proposal. */
export interface RuleEntry {
  id: string
  at: number
  action: string
  target: string | null
  effect: 'allow' | 'deny' | 'never-read'
  scope: 'session' | 'project'
  scopeKey: string
  expiresAt: number | null
  /** The user's own wording. */
  text: string
  /** The agent's phrasing, kept separate. */
  request: string
  confirmed: boolean
  provenance: 'user-confirmed' | 'agent-proposed'
}

export interface NetworkAllow {
  domain: string
  grantedAt: number
  source: 'user' | 'approval'
}

/** The published per-session view, exactly as the host exposes it. */
export interface VibeGuardView {
  /** Current effective tier. */
  mode: Tier
  /** Class table: class name -> outcome. */
  classes: Record<string, Tier>
  /** Secrets prefixes plus confirmed deny-rule targets (guard.ts view()). */
  denyList: string[]
  networkAllowlist: NetworkAllow[]
  grants: Grant[]
  capabilityGrants: CapabilityGrant[]
  pending: PendingRequest[]
  /** User rules: confirmed ones are authority, proposed ones are only a request. */
  rules: RuleEntry[]
  /** The user's editable rulesheet sections (stored free-text lines). */
  rulesheet?: { allow: string[]; deny: string[]; environment: string[] }
  ledger: LedgerEntry[]
  decisions: DecisionEntry[]
}

/**
 * ASSUMPTIONS about the host face (the host is written in parallel; these are
 * the two members the client needs on top of the published view):
 *
 * 1. `view(sessionId)` — the same view resolved per Session, so the tab can
 *    show the ledger per session/project. Without it the client falls back to
 *    the view `ctx.get('vibeGuard')` returns for the current Session.
 * 2. `apply(sessionId, tier)` — moves the TWO REAL KNOBS only
 *    (`setSandboxMode(session, 'workspace-write')` +
 *    `setApprovalPolicy(session, 'ask')` on the host). The client cannot call
 *    those host functions itself: `@deepseek-ai/dsh-sandbox-policy` and
 *    `@deepseek-ai/dsh-user-approval` are host packages, not in the client
 *    module table. No named preset is contributed for this — `auto` is reserved
 *    for the Auto integration and `custom` presets cannot be persisted.
 *
 * Both are optional in this type so a host without them degrades to a read-only
 * tab instead of throwing.
 *
 * The host reaches the client through the /api channel, not through a service
 * read: a client plugin runs in the browser against the module table and cannot
 * read a host service. So the client fetches `/api/dsh-vibe-guard/state` and
 * POSTs `/api/dsh-vibe-guard/tier` and `/api/dsh-vibe-guard/revoke`.
 */
export interface VibeGuardFace extends VibeGuardView {
  view?: (sessionId: SessionId) => VibeGuardView
  apply?: (sessionId: SessionId, tier: Tier) => void
  /** Optional invalidation observable; without it the store refreshes on read. */
  invalidations?: HostObservable<{ count: number }>
}

/** Store state the tab and the picker subscribe to. */
export interface VibeGuardState {
  view: VibeGuardView | null
  error: string | null
}

/** Host route access for the tab's tools (decision log, reviewer card, dry-run, suggestions). */
export interface VibeGuardHost {
  session: string
  get: (path: string) => Promise<any>
  post: (path: string, body: unknown) => Promise<any>
  /** A same-origin URL (export download link). */
  url: (path: string) => string
}
