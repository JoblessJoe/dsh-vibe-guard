import type { Resolution } from '../policy/index.ts'
import type { DecisionRow } from './decision-row.ts'
import type { GateCall } from './gate-call.ts'
import type { GateDecision } from './gate-types.ts'
import { CHAT_TAG, chatNote } from './chat-notes.ts'
import { recordBlocked } from './block-voice.ts'
import { classifierHead } from './classifier-head.ts'

/**
 * At the auto tier the guard never hands a decision to a user who cannot see
 * it: every call that would ask is blocked HERE, in the guard's own voice, so
 * the agent is never told "the user rejected" when the user never saw anything
 * (BUG-53). This covers the reviewer's `ask` verdict, the deterministic policy
 * (catastrophic floor, opaque commands, out-of-scope classes, review disabled),
 * and any stored verdict. The reason names the decider and, when the reviewer
 * gave one, quotes its sentence.
 */
export function blockInAutoTier(c: GateCall, decision: DecisionRow, resolution: Resolution, sampledOut: boolean): GateDecision {
  const { guard, exec, scope, call } = c
  // R2: the policy carries its own agent-facing wording — the gate never
  // rewrites policy strings. At the ask tier `reason` is untouched, so
  // this only differs where the policy supplied an `agentReason`.
  const autoReason = resolution.agentReason ?? resolution.reason
  const reviewed = guard.reflect !== null && (guard.reflect.peekVerdict(scope, call.fingerprint) !== undefined
    || guard.reflect.peekFailure(scope, call.fingerprint) !== null)
  const off = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope, sampledOut) ?? null : null
  const head = reviewed
    ? classifierHead(guard, scope, call.fingerprint)
    : off !== null
      ? sampledOut
        ? `the auto-approval classifier skipped this call (${off}), so this flagged call was not reviewed (${autoReason})`
        : `the auto-approval classifier is off for this session (${off}), so this flagged call could not be reviewed (${autoReason})`
      : `the deterministic policy refused it (${autoReason})`
  // MED-5: a sampled-out skip is the classifier's own frequency decision,
  // not a deterministic refusal — name the decider accordingly.
  const decider = reviewed || sampledOut ? 'auto-approval classifier' : 'deterministic policy'
  const denyReason = recordBlocked({
    guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
    fingerprint: call.fingerprint, cls: call.cls,
    provenance: reviewed ? 'reviewer' : 'class-default', latencyMs: decision.latencyMs,
    decider, head,
  })
  chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
  return { kind: 'deny', reason: denyReason }
}
