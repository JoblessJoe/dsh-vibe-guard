import { classify, resolvePath } from '../classifier/index.ts'
import { capabilityFor } from '../capabilities.ts'
import type { VibeGuard } from '../guard/index.ts'
import type { GateDecision, GateExec } from './gate-types.ts'

/**
 * Escalation: always a user prompt, never auto. Only the answerer, on approval,
 * records the one-shot escalation for the exact target command.
 * This runs BEFORE the hostIsPreset check on purpose: an escalation is a
 * request to the USER, and the user's prompt must not be swallowed just
 * because this session's sandbox is not the Vibe Guard preset.
 */
export function askUserToEscalate(guard: VibeGuard, exec: GateExec): GateDecision {
  const a = (exec.arguments ?? {}) as Record<string, unknown>
  const sid = exec.agent?.session?.id ?? 'session:anonymous'
  const cwd = exec.agent?.session?.header?.cwd ?? process.cwd()
  const target = String(a.command ?? '')
  // LOW-12: record the target's REAL class (the classifier computed it), not
  // a hardcoded 'destructive' — an escalate target that classifies as, say,
  // network or secrets must keep its class in the audit row.
  const call = classify('bash', { command: target }, cwd, (p) => resolvePath(p))
  if (exec.callId !== undefined) {
    guard.commandByCall.set(exec.callId, { command: target, cls: call.cls, scope: sid, fingerprint: call.fingerprint, paths: call.paths, root: cwd })
    guard.requestsByCall.set(exec.callId, {
      tool: exec.name, capability: capabilityFor('rule-write', null), scope: sid, host: null,
      fingerprint: `escalate:${call.fingerprint}`, escalate: call.fingerprint,
    })
  }
  const reason = `escalate: the agent asks to run a blocked command: ${target} — its reason: ${String(a.reason ?? '(none)')}`
  // R25: the decision log shows the agent's ask, not only the later ask-outcome event.
  guard.audit.record({
    id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: sid, tool: exec.name, command: target,
    fingerprint: `escalate:${call.fingerprint}`, cls: call.cls, outcome: 'ask', reason, provenance: 'class-default',
  })
  return { kind: 'ask', reason }
}
