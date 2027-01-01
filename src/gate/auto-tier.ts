import type { VibeGuard } from '../guard/index.ts'
import { CHAT_TAG, chatNote, reasonClause, secs } from './chat-notes.ts'
import { noteBackstop } from './reviewer-backstop.ts'
import { userMessagesFor } from './session-messages.ts'
import { allow, buildAutoTierCall, classifierHeadFor, reject, type AutoTierCall } from './auto-tier-call.ts'
import { deterministicFloor, pluginManagerFastPath, userNamedProjectFastPath } from './auto-tier-fast-paths.ts'

/**
 * Auto tier: ZERO prompts, like Claude Code auto mode. Every approval request is
 * decided here; the UI terminal is never reached. The deterministic layer already
 * judged the call; the reviewer model judges what is left; what nobody vouches
 * for is rejected outright — IN THE GUARD'S VOICE (BUG-53/BUG-55): the
 * ApprovalOutcome is a closed, reason-less union, so a bare `'rejected'` makes
 * the harness synthesize "the user rejected ..." even though the classifier
 * decided. Every refusal therefore carries the classifier-voice reason, cached
 * against the callId so the gate (escalation interception) or the post-execute
 * rewriter (self-approving tools like plugin_manager) can hand it to the agent
 * instead of the harness text.
 */
export async function decideAutoTier(guard: VibeGuard, req: any, scope: string): Promise<string> {
  const callId = req.callId
  // The gate already decided this exact call (escalation interception or a
  // pre-approved exit): reuse the decision — never a second review that could
  // contradict the first, never a second model call.
  if (callId !== undefined) {
    const prior = guard.autoDecisions.get(callId)
    if (prior !== undefined) return prior.outcome
  }
  const c = buildAutoTierCall(guard, req, scope)
  return pluginManagerFastPath(c)
    ?? userNamedProjectFastPath(c)
    ?? deterministicFloor(c)
    ?? refuseStoredRefusal(c)
    ?? refuseWhenReviewerUnavailable(c)
    ?? await reviewAtAutoTier(c)
}

/**
 * The gate already reviewed this exact call — or this target in another form —
 * and stored `ask`: block without paying for a second review.
 */
function refuseStoredRefusal(c: AutoTierCall): string | undefined {
  const { guard, scope, fp, cmdInfo, command, sem } = c
  if (fp !== '' && guard.reflect?.adoptRefusal(scope, fp, sem) === true) {
    guard.emit('review-cached', scope, { cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? '') })
  }
  if (fp !== '' && guard.reflect !== null && guard.reflect.peekVerdict(scope, fp) === 'ask') {
    return reject(c, 'auto-approval classifier', classifierHeadFor(c))
  }
  return undefined
}

/**
 * Backstop: reviewer disabled, route broken, the frequency knob sampled this
 * call out, or the session's review cap is spent — block outright. There is no
 * prompt to fall back to in the auto tier. On the way out it RESERVES a review
 * slot (issue 4) — synchronously, before any await — so the cap is a
 * check-time budget and concurrent escalations cannot overshoot it.
 */
function refuseWhenReviewerUnavailable(c: AutoTierCall): string | undefined {
  const { guard, scope, fp, cmdInfo, command } = c
  if (guard.autoReview === null || guard.autoReview.enabled !== true
    || guard.reflect === null
    || !guard.reflect.shouldReview()) {
    // MED-5: a plain sample-out is NOT "no reviewer available" — it is a
    // frequency decision. Name it, and log it like the main gate does.
    const backstop = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope) ?? null : null
    if (backstop !== null) {
      guard.emit('review-cap', scope, { reason: backstop })
      return reject(c, 'deterministic policy', `the auto-approval classifier is off for this session (${backstop}), so this flagged call could not be reviewed`)
    }
    if (guard.autoReview?.enabled === true && guard.reflect !== null) {
      guard.emit('review-sampled-out', scope, {
        reason: guard.reflect.unavailableReason(scope, true),
        cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? ''),
      })
      return reject(c, 'auto-approval classifier', `the auto-approval classifier skipped this call (${guard.reflect.unavailableReason(scope, true)}), so this flagged call was not reviewed`)
    }
    return reject(c, 'deterministic policy', 'the deterministic policy refused it (no reviewer is available, so the auto tier cannot clear this call)')
  }
  if (!guard.reflect.reserve(scope)) {
    const off = guard.reflect.unavailableReason(scope)
    guard.emit('review-cap', scope, { reason: off })
    return reject(c, 'deterministic policy', `the auto-approval classifier is off for this session (${off ?? 'no reviewer is available'}), so this flagged call could not be reviewed`)
  }
  return undefined
}

/**
 * The reviewer decides. It sees ONLY the user's typed messages and this bare
 * call — never the agent's prose or tool outputs (reasoning-blind: measured
 * to degrade judgment). The agent's justification travels only as an untrusted
 * label inside the flagged reason.
 */
async function reviewAtAutoTier(c: AutoTierCall): Promise<string> {
  const { guard, req, scope, callId, cmdInfo, command, fp, verdictFp, sem } = c
  const reflect = guard.reflect!
  let verdict
  const rvT0 = performance.now()
  const ownsExec = !guard.execByScope.has(scope)
  if (ownsExec) guard.execByScope.set(scope, { agent: req.agent })
  let usage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
  try {
    verdict = await reflect.justify({
      scope,
      ...(req.callId !== undefined ? { callId: req.callId } : {}),
      command,
      cls: cmdInfo?.cls ?? 'exec',
      reason: `flagged by the safety layer: ${c.reason}`,
      // Subagent sessions have no user messages of their own; the reviewer
      // follows the parent chain instead (2026-12-17).
      ...userMessagesFor(guard, scope, req.agent?.session),
      // B8: carry this call's agent so the reviewer reads its own session
      // header instead of a shared slot a concurrent call could swap.
      exec: { agent: req.agent },
    }, verdictFp, req.signal, (u) => { usage = u }, true)
  } finally {
    if (ownsExec) guard.execByScope.delete(scope)
  }
  guard.emit('reviewer-verdict', scope, {
    verdict: String(verdict), latencyMs: Math.round(performance.now() - rvT0),
    cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: command,
    failed: reflect.peekFailure(scope, verdictFp),
    tokens: usage,
  })

  noteBackstop(guard, scope)
  if (fp !== '') reflect.mirrorRefusal(scope, fp, sem)
  if (verdict === 'allow') {
    // Audit-only: a reviewer allow is NEVER a ledger grant and NEVER writes a
    // rule or escalation. The ledger stays user-sourced. allow() records the
    // single audit row with the reviewer provenance.
    chatNote(guard, callId, `${CHAT_TAG} reviewer allowed this flagged call (${cmdInfo?.cls ?? 'exec'}) in ${secs(performance.now() - rvT0)}${reasonClause(reflect.peekReason(scope, verdictFp))}`, false)
    return allow(c, 'auto: the approval reviewer allowed it — the auto tier never prompts.', 'reviewer')
  }
  // `ask` or any failure: refused in the classifier's voice — the agent hears
  // WHY from the model that decided, and never blames the user (BUG-53/BUG-55).
  return reject(c, 'auto-approval classifier', classifierHeadFor(c))
}
