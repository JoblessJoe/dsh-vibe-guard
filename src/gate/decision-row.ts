import type { Mode, Resolution } from '../policy/index.ts'
import type { GateCall } from './gate-call.ts'

/** The audit row for a gate decision; recorded ONCE per call, at the terminal point. */
export function buildDecisionRow(c: GateCall, mode: Mode, reason: string, resolution: Resolution) {
  const { exec, scope, call } = c
  return {
    id: exec.callId ?? crypto.randomUUID(),
    at: Date.now(),
    session: scope,
    tool: exec.name,
    command: call.summary,
    fingerprint: call.fingerprint,
    cls: call.cls,
    outcome: mode === 'auto' ? 'auto' : mode === 'deny' ? 'deny' : 'ask',
    reason,
    provenance: resolution.provenance,
    ...c.sandboxField,
    latencyMs: performance.now() - c.t0,
  }
}

export type DecisionRow = ReturnType<typeof buildDecisionRow>
