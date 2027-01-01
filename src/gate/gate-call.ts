import type { classify } from '../classifier/index.ts'
import type { VibeGuard } from '../guard/index.ts'
import type { GateDecision, GateExec } from './gate-types.ts'

/** Everything the gate steps need to know about the one call being decided. */
export interface GateCall {
  guard: VibeGuard
  exec: GateExec
  args: Record<string, unknown>
  scope: string
  root: string
  project: string
  isCommand: boolean
  isRule: boolean
  call: ReturnType<typeof classify>
  /** Start of the decision, for the latency recorded on audit rows. */
  t0: number
  /** Audit-row field naming the sandbox level the call escalated to, when it did. */
  sandboxField: { sandbox?: string }
  /** True when the call asks for a sandbox escalation in the auto tier. */
  wantsEscalation: boolean
  /** The `next()` exit for a call that may carry a sandbox escalation. */
  allowOrBlockEscalation: (preApproved?: boolean) => Promise<GateDecision>
}
