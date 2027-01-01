import type { Resolution } from '../policy/index.ts'
import type { DecisionRow } from './decision-row.ts'
import type { GateCall } from './gate-call.ts'
import type { GateDecision } from './gate-types.ts'
import { CHAT_TAG, chatNote, reasonClause, secs } from './chat-notes.ts'
import { recordAllowed } from './block-voice.ts'
import { noteBackstop } from './reviewer-backstop.ts'
import { userMessagesFor } from './session-messages.ts'
import { SOFT } from './call-classes.ts'

/** The outcome of consulting the reviewer at the gate. */
export interface ReviewerConsult {
  /** Set when the reviewer allowed the call: the gate returns it. */
  allowed?: GateDecision
  /** The frequency knob rolled this call out of review. */
  sampledOut: boolean
}

/** A retry of the same command reuses the reviewer's earlier verdict about it. */
export function adoptEarlierRefusal(c: GateCall, sem: string): void {
  const { guard, scope, call, isRule } = c
  if (guard.reflect !== null && !isRule && guard.reflect.adoptRefusal(scope, call.fingerprint, sem)) {
    guard.emit('review-cached', scope, { cls: call.cls, fingerprint: call.fingerprint, command: call.summary })
  }
}

/**
 * Soft block: a stored `allow` verdict lets the call run; a stored `ask`
 * verdict falls through to the single auto-tier conversion, which blocks it in
 * the classifier's voice (BUG-53). Peek, don't consume: an `ask` verdict must
 * survive for the dedupe check (a retry of the same command must not pay for a
 * second review).
 */
export function allowOnStoredReviewerVerdict(c: GateCall, decision: DecisionRow): Promise<GateDecision> | undefined {
  const { guard, exec, scope, call, isRule } = c
  if (!(guard.reflect !== null && SOFT.has(call.cls) && !isRule)) return undefined
  if (guard.reflect.peekVerdict(scope, call.fingerprint) !== 'allow') return undefined
  // Read the reason BEFORE takeVerdict consumes the stored verdict.
  const storedReason = guard.reflect.peekReason(scope, call.fingerprint)
  guard.reflect.takeVerdict(scope, call.fingerprint)
  guard.audit.record({ ...decision, outcome: 'auto', provenance: 'reviewer',
    reason: "auto: a separate reviewer (cached verdict) found your typed messages authorize this call." })
  chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) — the reviewer's stored verdict for this exact command applies${reasonClause(storedReason)}`, false)
  return c.allowOrBlockEscalation(true)
}

/**
 * Auto-approval: consult the reviewer model HERE, at block time — no agent tool
 * round trip. Permissive by default: it traces the user's task, checks this call
 * fits that scope, and allows unless it contradicts the user or is destructive
 * beyond recovery. `allow` runs this call once (audit provenance `reviewer`,
 * never a ledger grant); anything else falls through to the block, which
 * the auto tier resolves in the guard's voice. Catastrophic commands are NOT a
 * hard block (BUG-54): they reach the reviewer too — only a user deny rule and
 * rule-writes stay unreviewable. Neither does UNPARSEABILITY (BUG-67): an
 * opaque command reaches the reviewer at ANY class.
 *
 * peekVerdict runs BEFORE the reservation: a deduped retry must never spend
 * a slot (issue 4). When the reviewer is ON it sees EVERY flagged call, not
 * just the configured classes (2026-12-28).
 */
export async function consultReviewerAtGate(c: GateCall, decision: DecisionRow, resolution: Resolution, sem: string): Promise<ReviewerConsult> {
  const { guard, scope, call, isRule } = c
  // MED-5: the frequency knob is rolled ONCE per call, here (after the dedupe
  // peek — a deduped retry must not roll), and the same roll shapes the story
  // the auto-tier deny block tells.
  if (!(guard.autoReview?.enabled === true && guard.reflect !== null && !isRule
    && guard.reflect.peekVerdict(scope, call.fingerprint) === undefined)) return { sampledOut: false }
  if (!guard.reflect.shouldReview()) return { sampledOut: recordSkippedReview(c) }
  // Reserve the slot HERE, synchronously, before the await (issue 4): the old
  // autoReviewAllowed gate moved the cap counter only when a review COMPLETED,
  // so N calls passing the check before the first finished all ran (telemetry:
  // 64/52/50 reviews against a cap of 50). A tripped cap falls through to the
  // auto-tier deny block, which names the reason in the agent's text.
  if (!guard.reflect.reserve(scope)) {
    guard.emit('review-cap', scope, { reason: guard.reflect.unavailableReason(scope) })
    return { sampledOut: false }
  }
  const allowed = await runReviewAtGate(c, decision, resolution, sem)
  return { sampledOut: false, ...(allowed !== undefined ? { allowed } : {}) }
}

/**
 * MED-5: a session backstop (cap / failure streak) wins the story; a plain
 * sample-out gets its own reason and a telemetry row instead of falling
 * through to the generic "deterministic policy refused it". Returns whether
 * the call was sampled out.
 */
function recordSkippedReview(c: GateCall): boolean {
  const { guard, scope, call } = c
  const backstop = guard.reflect!.unavailableReason(scope)
  if (backstop !== null) {
    guard.emit('review-cap', scope, { reason: backstop })
    return false
  }
  guard.emit('review-sampled-out', scope, {
    reason: guard.reflect!.unavailableReason(scope, true),
    cls: call.cls, fingerprint: call.fingerprint, command: reviewedCommandText(c),
  })
  return true
}

function reviewedCommandText(c: GateCall): string {
  return c.isCommand ? String(c.args.command ?? '') : c.call.summary
}

/** Run the reviewer; returns the gate's allow exit when it allowed the call. */
async function runReviewAtGate(c: GateCall, decision: DecisionRow, resolution: Resolution, sem: string): Promise<GateDecision | undefined> {
  const { guard, exec, scope, call } = c
  const commandText = reviewedCommandText(c)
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
    const verdict = await guard.reflect!.justify({
      scope,
      ...(exec.callId !== undefined ? { callId: exec.callId } : {}),
      command: commandText,
      cls: call.cls,
      reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(),
      // Subagent sessions have no user messages of their own; the reviewer
      // follows the parent chain instead (2026-12-17).
      ...userMessagesFor(guard, scope, exec.agent?.session),
      // B8: carry THIS call's exec so the reviewer reads its own session
      // header, not a shared scope slot a concurrent call could swap.
      exec,
    }, call.fingerprint, exec.signal, (u) => { usage = u }, true)
    guard.emit('reviewer-verdict', scope, {
      verdict, latencyMs: Math.round(performance.now() - rvT0),
      cls: call.cls, fingerprint: call.fingerprint, command: commandText,
      failed: guard.reflect!.peekFailure(scope, call.fingerprint),
      tokens: usage,
    })
    noteBackstop(guard, scope)
    guard.reflect!.mirrorRefusal(scope, call.fingerprint, sem)
    if (verdict !== 'allow') return undefined
    // An `ask` verdict is stored by justify() with a TTL: a retry of the same
    // command reuses it via the stored-verdict check instead of paying for a second review.
    recordAllowed({
      guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
      fingerprint: call.fingerprint, cls: call.cls, provenance: 'reviewer', latencyMs: decision.latencyMs, ...c.sandboxField,
      reason: "auto: the approval reviewer found this call serves the user's task within its scope.",
    })
    chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) in ${secs(performance.now() - rvT0)}${reasonClause(guard.reflect!.peekReason(scope, call.fingerprint))}`, false)
    return c.allowOrBlockEscalation(true)
  } finally {
    if (ownsExec) guard.execByScope.delete(scope)
  }
}
