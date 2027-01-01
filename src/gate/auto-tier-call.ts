import type { VibeGuard } from '../guard/index.ts'
import { semKey } from '../reflect/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { recordAllowed, recordBlocked } from './block-voice.ts'
import { classifierHead } from './classifier-head.ts'

/** What the auto-tier decision knows about one approval request. */
export interface AutoTierCall {
  guard: VibeGuard
  req: any
  scope: string
  callId: string | undefined
  /** The classified command info the gate recorded for this call, if any. */
  cmdInfo: ReturnType<VibeGuard['commandByCall']['get']>
  /** The host's reason string for the approval request. */
  reason: string
  command: string
  /** The command fingerprint; '' when the call was never classified. */
  fp: string
  /**
   * B2: an empty fingerprint means this call was never classified (plugin_manager,
   * or a host escalation that never produced a guard ask). Verdicts are keyed
   * (scope, fp) — letting such calls share the (scope, '') slot would leak one
   * review's verdict/reason into another's. Key unclassified calls per call:
   * nothing here is meant to be reused.
   */
  verdictFp: string
  /** The sandbox level of an escalation retry (`escalate sandbox to <level>: <why>`). */
  escalatedTo: string | undefined
  /** The target key refusals are shared under, null when the call has no resolvable target. */
  sem: string | null
}

export function buildAutoTierCall(guard: VibeGuard, req: any, scope: string): AutoTierCall {
  const callId = req.callId
  const request = guard.requestsByCall.get(callId)
  const cmdInfo = callId !== undefined ? guard.commandByCall.get(callId) : undefined
  const reason = String(req.reason ?? '')
  const fp = request?.fingerprint ?? cmdInfo?.fingerprint ?? ''
  return {
    guard, req, scope, callId, cmdInfo, reason,
    command: cmdInfo?.command ?? reason,
    fp,
    verdictFp: fp !== '' ? fp : `unclassified:${callId ?? crypto.randomUUID()}`,
    // The host's escalation reason names the level: `escalate sandbox to <level>: <why>`.
    escalatedTo: /^escalate sandbox to (\S+?):/.exec(reason)?.[1],
    sem: cmdInfo !== undefined ? semKey(cmdInfo.cls, cmdInfo.paths, cmdInfo.opaque) : null,
  }
}

/** Cache the decision against the callId (capped: oldest entry drops first). */
function remember(c: AutoTierCall, outcome: 'allowed-once' | 'rejected', why: string): void {
  if (c.callId === undefined) return
  const { guard } = c
  if (guard.autoDecisions.size >= CALL_MAP_CAP) {
    const oldest = guard.autoDecisions.keys().next()
    if (!oldest.done) guard.autoDecisions.delete(oldest.value)
  }
  guard.autoDecisions.set(c.callId, { outcome, reason: why })
}

/**
 * Refuse in the guard's voice: ONE audit row plus one cached reason the gate
 * or the post-execute rewriter hands to the agent — never the harness's
 * reason-less "the user rejected ..." text. Goes through recordBlocked, the
 * same recorder as the gate's own auto-tier block (R1: one voice).
 */
export function reject(c: AutoTierCall, decider: string, head: string): string {
  const full = c.reason.startsWith('escalate sandbox to')
    ? `${head} (this was a sandbox-escalation retry)` : head
  const agentReason = recordBlocked({
    guard: c.guard, scope: c.scope, callId: c.callId, tool: String(c.req.toolName ?? 'unknown'), command: c.command, fingerprint: c.fp,
    cls: (c.cmdInfo?.cls ?? 'exec'), provenance: decider === 'auto-approval classifier' ? 'reviewer' : 'class-default',
    decider, head: full,
  })
  remember(c, 'rejected', agentReason)
  return 'rejected'
}

/**
 * Allow in the guard's voice: one audit row plus the cached decision, through
 * recordAllowed — the same recorder as the gate's own allow path (R1). Every
 * decideAutoTier decision records EXACTLY one audit row (the gate defers its
 * own row when an escalation is pending), so the log keeps the one-row-per-
 * call invariant with the FINAL outcome.
 */
export function allow(c: AutoTierCall, why: string, provenance: 'class-default' | 'reviewer' = 'class-default'): string {
  recordAllowed({
    guard: c.guard, scope: c.scope, callId: c.callId, tool: String(c.req.toolName ?? 'unknown'), command: c.command, fingerprint: c.fp,
    cls: (c.cmdInfo?.cls ?? 'exec'), reason: why, provenance,
    ...(c.escalatedTo !== undefined ? { sandbox: c.escalatedTo } : {}),
  })
  remember(c, 'allowed-once', '')
  return 'allowed-once'
}

/** The classifier's refusal head, quoting its one-sentence reason when given. */
export function classifierHeadFor(c: AutoTierCall): string {
  return classifierHead(c.guard, c.scope, c.verdictFp)
}
