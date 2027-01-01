import type { Resolution } from '../policy/index.ts'
import type { DecisionRow } from './decision-row.ts'
import type { GateCall } from './gate-call.ts'
import type { GateDecision } from './gate-types.ts'
import { CHAT_TAG, chatNote } from './chat-notes.ts'

/** The policy (or a user deny rule) refused the call: record it and deny. */
export function denyByPolicy(c: GateCall, decision: DecisionRow, resolution: Resolution): GateDecision {
  const { guard, exec } = c
  guard.audit.record(decision)
  // The call is dead: drop its per-call bookkeeping so the capped maps do
  // not accumulate entries for commands that will never run (review B14).
  if (exec.callId !== undefined) {
    guard.requestsByCall.delete(exec.callId)
    guard.commandByCall.delete(exec.callId)
    guard.rulesByCall.delete(exec.callId)
  }
  // The hint is what the agent sees: escalate to the user, do not work around it.
  chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
  return { kind: 'deny', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim() }
}
