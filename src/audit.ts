/**
 * Decision audit. Every ask, auto-pass, and denial is recorded with reason and
 * provenance so the user can see WHY an action was allowed, asked, or denied.
 *
 * Approval decisions themselves are already persisted by the host through the
 * `approval/asked` + `approval/decided` pair; this log records the classifier's
 * own decisions, which the host never sees.
 *
 * @module dsh-vibe-guard/audit
 */

import type { Outcome, Provenance } from './ledger.ts'

export interface Decision {
  id: string
  at: number
  session: string
  tool: string
  command: string
  /** Normalized command AST + resolved target — what a grant is keyed on. */
  fingerprint: string
  cls: string
  outcome: Outcome
  reason: string
  provenance: Provenance
}

export class Audit {
  private decisions: Decision[] = []
  /**
   * Optional persistent sink (see telemetry.ts). Called with every recorded
   * decision; the sink itself is fail-safe, and this call is wrapped anyway so a
   * broken sink can never break a permission decision. Null = in-process only.
   */
  sink: ((decision: Decision & { latencyMs?: number }) => void) | null = null

  record(decision: Decision & { latencyMs?: number }): Decision {
    this.decisions.push(decision)
    // Persist through the host session log when a session is available.
    try { this.sink?.(decision) } catch { /* the sink must never break the decision */ }
    return decision
  }

  view(session?: string): Decision[] {
    return session === undefined ? this.decisions : this.decisions.filter((d) => d.session === session)
  }

  get size(): number {
    return this.decisions.length
  }
}
