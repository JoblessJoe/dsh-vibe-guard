/**
 * Append-only trust ledger.
 *
 * The agent can NEVER write to it. Only user-sourced evidence appends an entry:
 * an approval click, an explicit user instruction naming action + target + scope,
 * or N identical prior approvals. A deny-tier decision is never upgradable; an
 * `ask` can drop to `auto` only through this ledger.
 *
 * @module dsh-vibe-guard/ledger
 */

export type Outcome = 'auto' | 'ask' | 'deny' | 'approved' | 'rejected'
// `reviewer` marks an audit entry waved through by the auto-approval model. It is
// an AUDIT provenance only: the trust ledger below still appends exclusively from
// user-sourced decisions, never from a reviewer verdict.
export type Provenance = 'user-instruction' | 'approval-click' | 'prior-approvals' | 'class-default' | 'deny-tier' | 'reviewer'
  // Observe-only rows: the guard stood down for this session (its sandbox is not the preset).
  | 'guard-inert'

export interface LedgerEntry {
  id: string
  at: number
  tool: string
  command: string
  /** Normalized command AST + resolved target — the key the N-approvals rule counts on. */
  fingerprint: string
  /** The session this approval happened in; the tab only shows its own session's entries. */
  scope?: string
  outcome: Outcome
  reason: string
  provenance: Provenance
}

export interface Grant {
  /** Normalized command AST + resolved target, NOT a glob. */
  fingerprint: string
  /** Session or project scope key. */
  scope: string
  /** ms epoch; null = session-scoped only. */
  expiresAt: number | null
  source: 'user' | 'approval'
}

/** Identical prior approvals needed before a class-default `ask` drops to `auto`. */
export const PRIOR_APPROVALS_TO_AUTO = 3

/**
 * Grant lifetime for a user-confirmed "always allow". ONE definition in
 * consts.ts (code review 2026-12-26): the capability grants share it — it was
 * two copies of the same 24h. Re-exported here for existing importers.
 */
export { GRANT_TTL_MS } from './consts.ts'
import { CALL_MAP_CAP, GRANT_TTL_MS } from './consts.ts'

/** Hard cap so a long-lived `dsh web` process cannot grow without bound. */
export const MAX_LEDGER_ENTRIES = 1000

export class TrustLedger {
  private entries: LedgerEntry[] = []
  private grants = new Map<string, Grant>()
  private approvals = new Map<string, number>()

  /** Append is the only mutation path, and it refuses agent-sourced evidence. */
  append(entry: LedgerEntry, source: Provenance): void {
    if (source === 'class-default' || source === 'deny-tier') {
      // A decision is recorded, but a recorded decision is not authority.
      this.push(entry)
      return
    }
    if (source === 'prior-approvals' && (this.approvals.get(`*\u0000${entry.fingerprint}`) ?? 0) < PRIOR_APPROVALS_TO_AUTO) {
      // Approvals are counted per scope (see countApproval); a prior-approvals
      // entry carries no scope, so it reads the unscoped counter. The live
      // answerer path never uses this provenance — it grants with 'approval-click'.
      return
    }
    this.push(entry)
  }

  /** Trimming keeps the newest entries; the ledger is append-only, never edited. */
  private push(entry: LedgerEntry): void {
    this.entries.push(entry)
    if (this.entries.length > MAX_LEDGER_ENTRIES) this.entries.splice(0, this.entries.length - MAX_LEDGER_ENTRIES)
  }

  /** Record a user-sourced grant for the exact parsed command. */
  grant(fingerprint: string, scope: string, source: 'user' | 'approval', ttlMs = GRANT_TTL_MS): Grant {
    const g: Grant = { fingerprint, scope, expiresAt: ttlMs === null ? null : Date.now() + ttlMs, source }
    this.grants.set(`${scope}\u0000${fingerprint}`, g)
    return g
  }

  /** Whether a fingerprint has a live, user-sourced grant in this scope. */
  lookup(fingerprint: string, scope: string): Grant | undefined {
    const g = this.grants.get(`${scope}\u0000${fingerprint}`)
    if (g === undefined) return undefined
    if (g.expiresAt !== null && g.expiresAt < Date.now()) {
      this.grants.delete(`${scope}\u0000${fingerprint}`)
      return undefined
    }
    return g
  }

  /**
   * Count identical prior approvals; the only path to a class-default downgrade.
   * Keyed per SCOPE as well as fingerprint: two approvals in one session and one
   * in another must not sum to a grant in the second session.
   */
  countApproval(fingerprint: string, scope = '*'): number {
    const key = `${scope}\u0000${fingerprint}`
    const n = (this.approvals.get(key) ?? 0) + 1
    // BUG-78: this map was the ledger's one unbounded structure (the entries
    // array is capped at MAX_LEDGER_ENTRIES; approvals grew with every
    // fingerprint x scope the process ever saw). Same idiom as the gate's
    // capped maps (LOW-11): `>=` BEFORE the insert, oldest (insertion order)
    // drops first, so the steady state is exactly CALL_MAP_CAP.
    if (this.approvals.size >= CALL_MAP_CAP && !this.approvals.has(key)) {
      const oldest = this.approvals.keys().next()
      if (!oldest.done) this.approvals.delete(oldest.value)
    }
    this.approvals.set(key, n)
    return n
  }

  revoke(fingerprint: string): boolean {
    let removed = false
    for (const key of [...this.grants.keys()]) {
      if (key.endsWith(`\u0000${fingerprint}`)) {
        this.grants.delete(key)
        removed = true
      }
    }
    // Clear the approval count too: otherwise the NEXT approval of the same
    // command re-grants instantly (countApproval is still >= the threshold),
    // and a revoke that is undone by the next click is no revoke.
    for (const key of [...this.approvals.keys()]) {
      if (key.endsWith(`\u0000${fingerprint}`)) this.approvals.delete(key)
    }
    return removed
  }

  view(scope: string): { grants: Grant[]; ledger: LedgerEntry[] } {
    return {
      grants: [...this.grants.values()].filter((g) => g.scope === scope),
      ledger: this.entries.filter((e) => e.scope === scope),
    }
  }

  get size(): number {
    return this.entries.length
  }
}
