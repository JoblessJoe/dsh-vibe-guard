import type { VibeGuard } from '../guard/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { decideAutoTier } from './auto-tier.ts'
import { CHAT_TAG, chatNote, chatNoteAppend, inertLine } from './chat-notes.ts'
import { classifierDenyReason } from './block-voice.ts'
import type { GateDecision, GateExec } from './gate-types.ts'

export interface EscalationExit {
  wantsEscalation: boolean
  /** Recorded on every decision row of this call (B1/T7). */
  sandboxField: { sandbox?: string }
  allowOrBlockEscalation: (preApproved?: boolean) => Promise<GateDecision>
}

/**
 * A sandbox-escalation retry in the auto tier is decided at the gate, in the
 * guard's voice (BUG-55). If the gate let the call through, the tool body
 * would ask the approval channel, the answerer's auto-tier decision would
 * come back as the reason-less `'rejected'`, and the harness would
 * synthesize "the user rejected escalating this command ..." — text the
 * agent reads as a human refusal although the classifier decided. Blocking
 * at the gate keeps the decider named and never reaches that synthesis.
 *
 * `carriesSandboxArgs` is true for command and path tools, the only ones that
 * can ask for `sandbox_permissions`.
 */
export function createEscalationExit(
  guard: VibeGuard,
  exec: GateExec,
  args: Record<string, unknown>,
  scope: string,
  carriesSandboxArgs: boolean,
  next: () => Promise<GateDecision>,
): EscalationExit {
  const wantsEscalation = guard.currentTier(scope) === 'auto'
    && carriesSandboxArgs
    && typeof args.sandbox_permissions === 'string' && (args.sandbox_permissions as string).length > 0
  const sandbox = wantsEscalation ? String(args.sandbox_permissions) : undefined
  const sandboxField = sandbox !== undefined ? { sandbox } : {}
  const sandboxLine = `${CHAT_TAG} this call ran with the sandbox raised to ${sandbox}${String(args.justification ?? '') !== '' ? ` (reason given: "${inertLine(String(args.justification).slice(0, 160))}")` : ''}.`

  /** Emit the escalation telemetry event with the shared detail fields. */
  const emitEscalation = (extra: Record<string, unknown>): void => {
    const escDetail = { tool: exec.name, permissions: String(args.sandbox_permissions), justification: String(args.justification ?? ''), command: String(args.command ?? '') }
    guard.emit('sandbox-escalation', scope, { ...escDetail, ...extra })
  }

  /** The call is already cleared: the escalation rides that decision. */
  const allowPreApproved = (): Promise<GateDecision> => {
    emitEscalation({ outcome: 'allowed', via: 'pre-approved exit' })
    const callId = exec.callId
    if (callId !== undefined) {
      if (guard.autoDecisions.size >= CALL_MAP_CAP) {
        const oldest = guard.autoDecisions.keys().next()
        if (!oldest.done) guard.autoDecisions.delete(oldest.value)
      }
      guard.autoDecisions.set(callId, { outcome: 'allowed-once', reason: '' })
    }
    chatNoteAppend(guard, callId, sandboxLine)
    return next()
  }

  /** Run the auto-tier decision for the escalation; a refusal becomes the gate's own deny. */
  const decideEscalation = async (): Promise<GateDecision> => {
    const callId = exec.callId
    const outcome = await decideAutoTier(guard, {
      toolName: exec.name,
      ...callId !== undefined ? { callId } : {},
      reason: `escalate sandbox to ${String(args.sandbox_permissions)}: ${String(args.justification ?? '(none)')}`,
      agent: exec.agent,
      ...exec.signal !== undefined ? { signal: exec.signal } : {},
    }, scope)
    emitEscalation({ outcome: outcome === 'allowed-once' ? 'allowed' : 'refused' })
    if (outcome === 'allowed-once') { chatNoteAppend(guard, callId, sandboxLine); return next() }
    // decideAutoTier recorded the audit row and cached the classifier-voice
    // reason; hand it to the pipeline as the gate's own deny and consume the
    // cache so the post-execute rewriter does not restate it.
    const cached = callId !== undefined ? guard.autoDecisions.get(callId) : undefined
    if (callId !== undefined) guard.autoDecisions.delete(callId)
    chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
    return { kind: 'deny', reason: cached?.reason ?? classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it') }
  }

  /**
   * The `next()` exit for a call that may carry a sandbox escalation.
   * `preApproved` is for the exits where the call is already cleared — the
   * reviewer just allowed this exact command at the gate, a memory write
   * (BUG-35: never blocked), or a user-approved secrets escalation: the
   * escalation rides that decision instead of paying for a second review
   * that could contradict it. Otherwise the auto-tier decision runs here.
   */
  const allowOrBlockEscalation = async (preApproved = false): Promise<GateDecision> => {
    if (!wantsEscalation) return next()
    return preApproved ? allowPreApproved() : decideEscalation()
  }

  return { wantsEscalation, sandboxField, allowOrBlockEscalation }
}
