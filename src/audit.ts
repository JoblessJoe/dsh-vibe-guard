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

/** Hard cap so a long-lived `dsh web` process cannot grow the decision log without bound. */
export const MAX_AUDIT_DECISIONS = 2000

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
  /** Sandbox level this call asked to raise itself to (escalation retry); absent otherwise. */
  sandbox?: string
  /** The harness tool the agent really called when the gate rewrote it (`apply_patch` → `write`). */
  aliasOf?: string
  /** Every path the call touches, when the row's single `command` cannot carry them (apply_patch). */
  paths?: string[]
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
    // Issue 2 (telemetry analysis 2026-12-26): ONE row per call. A call can be
    // recorded twice — the gate's provisional `ask`/`auto` row plus the
    // re-decision row when a later stage (reviewer / auto-tier waterfall) flips
    // the tier mid-call. The id IS the harness callId, so a re-record REPLACES
    // the earlier row: the later decision is the final outcome, and the log
    // must never show both (they contradict each other).
    // A raised sandbox must be readable from the reason alone: telemetry keeps the
    // reason, not every extra field.
    if (decision.sandbox && !decision.reason.includes('sandbox raised')) decision = { ...decision, reason: `${decision.reason} [sandbox raised to ${decision.sandbox}]` }
    const at = this.decisions.findIndex((d) => d.id === decision.id)
    if (at >= 0) this.decisions[at] = decision
    else this.decisions.push(decision)
    // BUG-16 regressed here once: the ledger got a cap, the audit did not. A
    // long-lived `dsh web` process records a decision for EVERY gated call, so
    // the in-process log must trim like the ledger does. Oldest entries drop.
    if (this.decisions.length > MAX_AUDIT_DECISIONS) {
      this.decisions.splice(0, this.decisions.length - MAX_AUDIT_DECISIONS)
    }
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
