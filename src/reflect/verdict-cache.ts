import type { Verdict } from './types.ts'

/** Verdicts and escalations expire; they are one-shot anyway. */
export const TTL_MS = 10 * 60 * 1000

/**
 * An `ask` verdict (a refusal) lives as long as an allow: a retry of the same
 * action — or the same TARGET in another form, see semKey — reuses it instead
 * of paying for a second review (2026-12-29: a wrong-workspace session re-reviewed
 * the same refused edit four times). It is NOT a lockout: a new user message
 * drops it (invalidateAsks, BUG-69), so the user's "yes" always gets a fresh review.
 */
export const ASK_DEDUPE_MS = TTL_MS

interface StoredVerdict {
  v: Verdict
  at: number
  reason: string | null
  ttl: number
  failed?: string
  cached?: boolean
}

/** What a review outcome needs to be stored. */
export interface VerdictRecord {
  v: Verdict
  reason: string | null
  failed?: string
}

/** Reviewer verdicts and one-shot escalations, keyed by session and command fingerprint. */
export class VerdictCache {
  private verdicts = new Map<string, StoredVerdict>()
  private escalations = new Map<string, number>()

  private key(scope: string, fp: string): string {
    return `${scope}\0${fp}`
  }

  /** Drop expired bookkeeping (review B10): a long-lived session must not grow
   *  the verdict/escalation maps without bound. Cheap — called on write. */
  private sweep(now = Date.now()): void {
    for (const [k, e] of this.verdicts) if (now - e.at >= e.ttl) this.verdicts.delete(k)
    for (const [k, at] of this.escalations) if (now - at >= TTL_MS) this.escalations.delete(k)
  }

  /**
   * Store a review outcome. B1: an `ask` verdict is a short dedupe, an `allow`
   * a full-TTL consumable. A FAILED review is stored only so the gate can say
   * "reviewer failure" in the agent's text; peek/take ignore it, so a retry
   * gets a fresh review instead of a sticky refusal.
   */
  store(scope: string, fp: string, d: VerdictRecord): void {
    this.sweep()
    this.verdicts.set(this.key(scope, fp), { v: d.v, at: Date.now(), reason: d.reason, ttl: d.v === 'allow' ? TTL_MS : ASK_DEDUPE_MS,
      ...d.failed !== undefined ? { failed: d.failed } : {} })
  }

  /** One-shot: a fresh reviewer verdict for this exact call, consumed on read. */
  take(scope: string, fp: string): Verdict | undefined {
    const k = this.key(scope, fp)
    const e = this.verdicts.get(k)
    this.verdicts.delete(k)
    return e !== undefined && e.failed === undefined && Date.now() - e.at < e.ttl ? e.v : undefined
  }

  /** Like take but WITHOUT consuming: a stored verdict (e.g. `ask`) means a
   *  retry of the same command must not pay for a second review. */
  peek(scope: string, fp: string): Verdict | undefined {
    const e = this.verdicts.get(this.key(scope, fp))
    return e !== undefined && e.failed === undefined && Date.now() - e.at < e.ttl ? e.v : undefined
  }

  /** Copy a fresh refusal of `fp` under its target key so another form of the action finds it. */
  mirrorRefusal(scope: string, fp: string, sem: string | null): void {
    const e = this.verdicts.get(this.key(scope, fp))
    if (sem !== null && e !== undefined && e.v === 'ask' && e.failed === undefined && e.cached !== true) {
      this.verdicts.set(this.key(scope, sem), e)
    }
  }

  /** If `fp` has no live verdict but its target was refused in another form, adopt that refusal
   *  (no review, no slot). True when adopted — the stored entry is flagged `cached`. */
  adoptRefusal(scope: string, fp: string, sem: string | null): boolean {
    if (sem === null || this.peek(scope, fp) !== undefined) return false
    const e = this.verdicts.get(this.key(scope, sem))
    if (e === undefined || e.v !== 'ask' || e.failed !== undefined || Date.now() - e.at >= e.ttl) return false
    this.verdicts.set(this.key(scope, fp), { ...e, cached: true })
    return true
  }

  /** True when the stored refusal for `fp` was reused, not freshly reviewed. */
  isCached(scope: string, fp: string): boolean {
    return this.verdicts.get(this.key(scope, fp))?.cached === true
  }

  /** Why the last review of this exact call produced no verdict (timeout, no route, error), or null. */
  peekFailure(scope: string, fp: string): string | null {
    const e = this.verdicts.get(this.key(scope, fp))
    return e !== undefined && e.failed !== undefined && Date.now() - e.at < e.ttl ? e.failed : null
  }

  /** The stored reviewer reason for this exact call, without consuming it. The
   *  gate quotes it in the deny voice so the agent hears WHY from the classifier
   *  and never mistakes a reviewer block for a user rejection. Null when the
   *  reviewer gave no reason (or none survives the TTL). */
  peekReason(scope: string, fp: string): string | null {
    const e = this.verdicts.get(this.key(scope, fp))
    return e !== undefined && Date.now() - e.at < e.ttl ? e.reason : null
  }

  /**
   * A new user message changes the authority picture (BUG-69): drop the stored
   * `ask` verdicts for this session so a retried call gets a FRESH review
   * instead of reusing a refusal decided before the user said yes. `allow`
   * verdicts are consumable one-shots and stay.
   */
  invalidateAsks(scope: string): void {
    const prefix = `${scope}\0`
    for (const [k, e] of this.verdicts) {
      if (k.startsWith(prefix) && e.v === 'ask') this.verdicts.delete(k)
    }
  }

  /** Only the answerer, on a USER-approved escalate call, may call this. */
  addEscalation(scope: string, fp: string): void {
    this.sweep()
    this.escalations.set(this.key(scope, fp), Date.now())
  }

  takeEscalation(scope: string, fp: string): boolean {
    const k = this.key(scope, fp)
    const at = this.escalations.get(k)
    this.escalations.delete(k)
    return at !== undefined && Date.now() - at < TTL_MS
  }
}
