import { setCapped } from '../consts.ts'

/** After the failure streak trips, one probe review is allowed again after this long (half-open). */
export const FAILURE_COOLDOWN_MS = 60 * 1000

export interface ReviewLimits {
  maxConsecutiveFailures: number
  maxPerSession: number
}

/** The backstop state of one session, for the status card. */
export interface BudgetStatus {
  failures: number
  maxFailures: number
  used: number
  cap: number
  tripped: boolean
  halfOpenInMs: number | null
}

/**
 * How much reviewing each session may still do: the consecutive-failure streak
 * (a broken reviewer route) and the per-session slot cap (a runaway session).
 */
export class ReviewBudget {
  /** Consecutive reviewer failures per session (dsh-auto-mode backstop). */
  private failures = new Map<string, number>()
  /** When each session's last reviewer failure happened (for the cooldown). */
  private lastFailure = new Map<string, number>()
  /** Review slots SPENT per session (runaway guard). Spent at check time —
   *  a failed review keeps its slot, so failures count toward the cap too. */
  private reviews = new Map<string, number>()
  /** Slots RESERVED at check time, still in flight (Issue 4). Without this the
   *  cap is a TOCTOU: the counter only moves when a review COMPLETES, so N calls
   *  passing `autoReviewAllowed` before the first one finishes all run.
   *  Never swept, like the cap counters. */
  private reserved = new Map<string, number>()

  constructor(private limits: ReviewLimits) {}

  /**
   * May this session still use auto-review? A broken reviewer route (repeated
   * failures) or a runaway session (cap) stops it: every block then goes straight
   * to the user instead of trapping the task in deny loops or burning tokens.
   */
  allowed(scope: string): boolean {
    return !this.failureTripped(scope) && (this.reviews.get(scope) ?? 0) < this.limits.maxPerSession
  }

  /**
   * The failure streak is tripped only until the cooldown elapses: after
   * FAILURE_COOLDOWN_MS one probe review runs again (half-open) — a single further
   * failure re-trips it, a success resets it. Without this a transient outage
   * (model server restarting) switched the reviewer off for the whole session,
   * because the only reset was a successful review that could no longer happen.
   */
  private failureTripped(scope: string, now = Date.now()): boolean {
    if ((this.failures.get(scope) ?? 0) < this.limits.maxConsecutiveFailures) return false
    return now - (this.lastFailure.get(scope) ?? 0) < FAILURE_COOLDOWN_MS
  }

  /**
   * Why auto-review will not see this call, or null while it is available.
   * `sampledOut`: the caller already rolled the frequency knob for THIS call
   * (MED-5) — a sampled-out call now gets its own reason instead of falling
   * through to the generic "deterministic policy refused it" story, and the
   * gate records a telemetry event for the skip. Session backstops are checked
   * first: a session that tripped the cap or the failure streak is off for
   * every call, sampled or not.
   */
  unavailableReason(scope: string, sampledOut: boolean, sampleRate: number): string | null {
    const f = this.failures.get(scope) ?? 0
    if (this.failureTripped(scope)) return `${f} reviewer failures in a row; it retries automatically after ${Math.round(FAILURE_COOLDOWN_MS / 1000)}s`
    if ((this.reviews.get(scope) ?? 0) >= this.limits.maxPerSession) return `the ${this.limits.maxPerSession}-review limit for this session was reached; only a new session resets it`
    if (sampledOut) return `this call was sampled out (review sampling is at ${Math.round(sampleRate * 100)}%)`
    return null
  }

  /**
   * Reserve ONE review slot for this session, synchronously, at check time
   * (issue 4). The cap used to be a TOCTOU: `autoReviewAllowed` was consulted
   * and the counter only moved when a review COMPLETED, so N calls passing the
   * check before the first one finished all ran — telemetry saw 64/52/50
   * reviews against a cap of 50. Check + increment is one synchronous step
   * here; `settle` closes the reservation when the review completes, `release`
   * rolls it back when the review never runs. A FAILED review keeps its slot:
   * failures count toward the cap too.
   */
  reserve(scope: string): boolean {
    if (!this.allowed(scope)) return false
    // Half-open probe: the cooldown elapsed, so let ONE more failure re-trip it.
    if ((this.failures.get(scope) ?? 0) >= this.limits.maxConsecutiveFailures) setCapped(this.failures, scope, this.limits.maxConsecutiveFailures - 1)
    setCapped(this.reviews, scope, (this.reviews.get(scope) ?? 0) + 1)
    setCapped(this.reserved, scope, (this.reserved.get(scope) ?? 0) + 1)
    return true
  }

  /** Roll a reservation back — the review never ran, so the slot goes back. */
  release(scope: string): void {
    const n = this.reserved.get(scope) ?? 0
    if (n > 0) setCapped(this.reserved, scope, n - 1)
    setCapped(this.reviews, scope, Math.max(0, (this.reviews.get(scope) ?? 0) - 1))
  }

  /** A reserved review finished (allowed, refused, or failed): close the
   *  reservation. The slot itself stays SPENT — spent at check time. */
  settle(scope: string): void {
    const n = this.reserved.get(scope) ?? 0
    if (n > 1) setCapped(this.reserved, scope, n - 1)
    else this.reserved.delete(scope)
  }

  /** C2: the backstop state of one session, for the status card. */
  status(scope: string, now = Date.now()): BudgetStatus {
    const failures = this.failures.get(scope) ?? 0
    const tripped = this.failureTripped(scope, now)
    return {
      failures, maxFailures: this.limits.maxConsecutiveFailures, used: this.reviews.get(scope) ?? 0, cap: this.limits.maxPerSession, tripped,
      halfOpenInMs: tripped ? Math.max(0, FAILURE_COOLDOWN_MS - (now - (this.lastFailure.get(scope) ?? 0))) : null,
    }
  }

  /** C2: user-sourced reset of the failure streak and the spent-slot count (in-flight reservations stay). */
  reset(scope: string): void {
    this.failures.delete(scope)
    this.lastFailure.delete(scope)
    this.reviews.delete(scope)
  }

  /** Reviewer failure tracking: success resets the streak, a failure extends it. */
  noteFailure(scope: string): void {
    setCapped(this.failures, scope, (this.failures.get(scope) ?? 0) + 1)
    setCapped(this.lastFailure, scope, Date.now())
  }

  /** `preReserved`: the slot was already spent by `reserve` at check time, so
   *  a success does not increment the cap counter again. */
  noteSuccess(scope: string, preReserved = false): void {
    setCapped(this.failures, scope, 0)
    if (!preReserved) setCapped(this.reviews, scope, (this.reviews.get(scope) ?? 0) + 1)
  }
}
