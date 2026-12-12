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

export interface LedgerEntry {
  id: string
  at: number
  tool: string
  command: string
  /** Normalized command AST + resolved target — the key the N-approvals rule counts on. */
  fingerprint: string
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

/** Grant lifetime for a user-confirmed "always allow". */
export const GRANT_TTL_MS = 24 * 60 * 60 * 1000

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
    if (source === 'prior-approvals' && (this.approvals.get(entry.fingerprint) ?? 0) < PRIOR_APPROVALS_TO_AUTO) {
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

  /** Count identical prior approvals; the only path to a class-default downgrade. */
  countApproval(fingerprint: string): number {
    const n = (this.approvals.get(fingerprint) ?? 0) + 1
    this.approvals.set(fingerprint, n)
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
    return removed
  }

  view(scope: string): { grants: Grant[]; ledger: LedgerEntry[] } {
    return {
      grants: [...this.grants.values()].filter((g) => g.scope === scope),
      ledger: this.entries,
    }
  }

  get size(): number {
    return this.entries.length
  }
}
