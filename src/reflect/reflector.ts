/**
 * Reflect + escalate + auto-approval.
 *
 * Two layers under the deterministic gate:
 *
 *   1. Auto-approval reviewer — when the gate would ASK, a separate model call
 *      reviews it automatically (no agent round trip). Permissive by default: it
 *      traces the user's task, checks the call fits that scope, and allows unless
 *      it contradicts the user or is destructive beyond recovery. It sees ONLY the
 *      user's typed messages and the bare call — never the agent's prose or tool
 *      outputs (Anthropic measured that including them makes the judgment worse:
 *      rationalizations and injection). `allow` is not a standing grant — it
 *      covers this fingerprint for a 10-minute window (a retry of the same
 *      command auto-passes within it), then expires; anything else goes to the
 *      user.
 *   2. User deny rules are never reviewable — a rule the user confirmed is a hard
 *      block. Everything else the gate flags (including secrets and catastrophic-
 *      looking commands) is routed to the reviewer (BUG-54: no hard blocks).
 *
 * Failure backstop (dsh-auto-mode pattern): consecutive reviewer failures are
 * counted per session; past the cap the session stops auto-reviewing and every
 * block goes straight to the user, so a broken reviewer route cannot trap tasks.
 *
 * @module dsh-vibe-guard/reflect
 */

import type { ProjectRulesSection } from '../project-rules.ts'
import { BUILTIN_RULES } from './builtin-rulesheet.ts'
import { ReviewBudget, type BudgetStatus } from './review-budget.ts'
import { VerdictCache } from './verdict-cache.ts'
import { failureCause } from './verdict-parsing.ts'
import type { ReviewInput, ReviewUsage, Reviewer, Rulesheet, Verdict, VerdictDetail } from './types.ts'

export class Reflector {
  private cache = new VerdictCache()
  private budget: ReviewBudget
  private limits: { maxConsecutiveFailures: number; maxPerSession: number }

  constructor(
    public review: Reviewer = async () => 'ask',
    maxConsecutiveFailures = 3,
    maxPerSession = 50,
    /** Standing rules merged into every review input. Defaults to the built-ins. */
    public rulesheet: Rulesheet = BUILTIN_RULES,
    /**
     * Frequency knob: what fraction of the FLAGGED calls the reviewer sees.
     * Default 1 = today's behavior (every flagged call is reviewed). A value
     * in (0,1) reviews only that proportion — a skipped call is not judged
     * softer, it blocks like any unreviewed deterministic refusal. 0 turns
     * the reviewer off entirely (same effect as `enabled: false`, kept as a
     * knob of the frequency axis). The roll is per-call, not per-fingerprint:
     * a retry of a skipped command may land on a review or not, and reviewed
     * verdicts dedupe normally. The gate consults `shouldReview` before
     * spending a model call; the manual `vibe_guard_justify` tool is never
     * sampled (it is a deliberate one-off).
     */
    public sampleRate = 1,
    /**
     * Project-scoped rules (TODO 2026-12-26): the session's rules FILES (its
     * AGENTS.md, configured rulesheets — project-rules.ts), read at review
     * time so the reviewer sees the SAME rules the agent lives by. Wired in
     * plugin/auto-review-setup.ts from `core.sessionRoot`; null when the feature is not
     * configured. Read inside `justify`, so a rules-file edit reaches the next
     * review without a restart (the mtime cache makes it cheap).
     */
    public projectRules: ((scope: string) => ProjectRulesSection[]) | null = null,
    /**
     * Live rulesheet resolver: when set, the rulesheet is re-merged from the
     * store AT REVIEW TIME instead of using the constructor snapshot, so a
     * rulesheet edit (Web UI or a confirmed vibe_guard_rulesheet call) reaches
     * the next review without a restart. Wired in plugin/auto-review-setup.ts.
     */
    public rulesheetResolver: (() => Rulesheet) | null = null,
  ) {
    this.limits = { maxConsecutiveFailures, maxPerSession }
    this.budget = new ReviewBudget(this.limits)
  }

  get maxConsecutiveFailures(): number { return this.limits.maxConsecutiveFailures }
  set maxConsecutiveFailures(n: number) { this.limits.maxConsecutiveFailures = n }
  get maxPerSession(): number { return this.limits.maxPerSession }
  set maxPerSession(n: number) { this.limits.maxPerSession = n }

  /**
   * Does a flagged call merit a review? The Reflector owns the frequency
   * policy because it owns the other frequency knobs (maxPerSession, failure
   * streak). Deterministic and cheap — no I/O.
   */
  shouldReview(): boolean {
    if (this.sampleRate >= 1) return true
    if (this.sampleRate <= 0) return false
    return Math.random() <= this.sampleRate
  }

  // ---- review budget (failure streak and per-session cap) ----

  autoReviewAllowed(scope: string): boolean {
    return this.budget.allowed(scope)
  }

  unavailableReason(scope: string, sampledOut = false): string | null {
    return this.budget.unavailableReason(scope, sampledOut, this.sampleRate)
  }

  reserve(scope: string): boolean {
    return this.budget.reserve(scope)
  }

  release(scope: string): void {
    this.budget.release(scope)
  }

  status(scope: string, now = Date.now()): BudgetStatus {
    return this.budget.status(scope, now)
  }

  reset(scope: string): void {
    this.budget.reset(scope)
  }

  noteFailure(scope: string): void {
    this.budget.noteFailure(scope)
  }

  noteSuccess(scope: string, preReserved = false): void {
    this.budget.noteSuccess(scope, preReserved)
  }

  // ---- the review itself ----

  async justify(input: ReviewInput, fp: string, signal?: AbortSignal, onUsage?: (u: ReviewUsage | null) => void, preReserved = false): Promise<Verdict> {
    // Without a pre-reserved slot the caller spends one HERE (issue 4): the cap
    // is a check-time budget, so direct users of justify count against it too.
    // A tripped cap short-circuits to `ask` WITHOUT touching the reviewer or
    // storing a verdict — a failed review keeps its slot, so a tripped cap stays
    // tripped for the rest of the session.
    // BUG-77: the internally reserved slot must be accounted EXACTLY like the
    // pre-reserved one — noteSuccess must not spend it a second time (the old
    // code incremented `reviews` in both reserve AND noteSuccess, so a manual
    // vibe_guard_justify burned TWO cap slots per call), and the reservation
    // must be settled (it used to leak in `reserved` forever).
    const reservedHere = !preReserved && this.reserve(input.scope)
    if (!preReserved && !reservedHere) return 'ask'
    const slotSpent = preReserved || reservedHere
    const withRules = this.withStandingRules(input)
    const detail = await this.askReviewer(withRules, input.scope, slotSpent, signal, onUsage)
    // The reservation is closed either way — success or failure — the slot
    // stays spent (issue 4: failures count toward the session cap).
    if (slotSpent) this.budget.settle(input.scope)
    this.cache.store(input.scope, fp, detail)
    return detail.v
  }

  /** The review input with the rulesheet and project rules the reviewer must judge by. */
  private withStandingRules(input: ReviewInput): ReviewInput {
    const projectRules = this.resolveProjectRules(input)
    return { ...input, rulesheet: input.rulesheet ?? this.resolveRulesheet(), ...(projectRules !== undefined ? { projectRules } : {}) }
  }

  /**
   * Project rules are read HERE, at review time (not when the gate built the
   * input): a rules-file edit then reaches the next review without a restart,
   * and the mtime cache in project-rules.ts keeps the storm cheap. A throwing
   * resolver must not take the review down — the call falls back to no
   * project rules (the reviewer still sees the rulesheet and the user text).
   */
  private resolveProjectRules(input: ReviewInput): ProjectRulesSection[] | undefined {
    if (input.projectRules !== undefined || this.projectRules === null) return input.projectRules
    try {
      return this.projectRules(input.scope)
    } catch {
      return []
    }
  }

  /**
   * Live rulesheet: the resolver (set when the store is wired) re-merges at
   * review time so an edit reaches the next review without a restart. A
   * throwing resolver falls back to the constructor snapshot — a broken
   * store read never takes the review down.
   */
  private resolveRulesheet(): Rulesheet {
    if (this.rulesheetResolver === null) return this.rulesheet
    try {
      return this.rulesheetResolver()
    } catch {
      return this.rulesheet
    }
  }

  /** Run the reviewer and book the outcome against the backstop; a throw is a failed review. */
  private async askReviewer(input: ReviewInput, scope: string, slotSpent: boolean, signal?: AbortSignal, onUsage?: (u: ReviewUsage | null) => void): Promise<VerdictDetail> {
    try {
      const raw = await this.review(input, signal, onUsage)
      // A reviewer may answer with a plain verdict (old shape) or the detail
      // carrying its one-sentence reason. Normalize to the detail.
      const d: VerdictDetail = typeof raw === 'string'
        ? { v: raw === 'allow' ? 'allow' : 'ask', reason: null }
        : { v: raw?.v === 'allow' ? 'allow' : 'ask', reason: typeof raw?.reason === 'string' ? raw.reason : null,
            ...typeof raw?.failed === 'string' ? { failed: raw.failed } : {} }
      // Unreadable output is a reviewer failure, not a verdict: count it against the backstop.
      // BUG-77: with the slot spent by reserve above (either caller's reserve
      // or this one's), a success must not spend it a SECOND time;
      // noteSuccess(true) only resets the failure streak.
      if (d.failed !== undefined) this.noteFailure(scope)
      else this.noteSuccess(scope, slotSpent)
      return d
    } catch (e) {
      this.noteFailure(scope)
      return { v: 'ask', reason: null, failed: failureCause(e) }
    }
  }

  // ---- stored verdicts and escalations ----

  takeVerdict(scope: string, fp: string): Verdict | undefined {
    return this.cache.take(scope, fp)
  }

  peekVerdict(scope: string, fp: string): Verdict | undefined {
    return this.cache.peek(scope, fp)
  }

  mirrorRefusal(scope: string, fp: string, sem: string | null): void {
    this.cache.mirrorRefusal(scope, fp, sem)
  }

  adoptRefusal(scope: string, fp: string, sem: string | null): boolean {
    return this.cache.adoptRefusal(scope, fp, sem)
  }

  isCached(scope: string, fp: string): boolean {
    return this.cache.isCached(scope, fp)
  }

  peekFailure(scope: string, fp: string): string | null {
    return this.cache.peekFailure(scope, fp)
  }

  peekReason(scope: string, fp: string): string | null {
    return this.cache.peekReason(scope, fp)
  }

  invalidateAsks(scope: string): void {
    this.cache.invalidateAsks(scope)
  }

  addEscalation(scope: string, fp: string): void {
    this.cache.addEscalation(scope, fp)
  }

  takeEscalation(scope: string, fp: string): boolean {
    return this.cache.takeEscalation(scope, fp)
  }
}
