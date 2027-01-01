import type { VibeGuard } from '../guard/index.ts'
import { REVIEWER_FAILURE_HEAD } from '../strings.ts'

/**
 * The agent-facing head of a classifier refusal. A reviewer that FAILED (timeout,
 * no route, unreadable output) gave no verdict at all — saying "the classifier
 * refused it" would make the agent think the command was unsafe.
 */
export function classifierHead(guard: VibeGuard, scope: string, fp: string): string {
  const failure = guard.reflect?.peekFailure(scope, fp) ?? null
  if (failure !== null) {
    return `the auto-approval classifier ${REVIEWER_FAILURE_HEAD} (${failure}) — a reviewer failure, NOT a verdict on the command; a retry gets a fresh review`
  }
  const why = guard.reflect?.peekReason(scope, fp) ?? null
  if (guard.reflect?.isCached(scope, fp) === true) {
    return `the auto-approval classifier ALREADY refused this same action earlier in this session (not re-reviewed${why !== null ? `: ${why}` : ''}) — retrying in another form gets the same answer until the user says otherwise in chat`
  }
  return why !== null ? `the auto-approval classifier refused it: ${why}` : 'the auto-approval classifier refused it (it gave no reason)'
}
