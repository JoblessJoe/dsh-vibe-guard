import type { GateCall } from './gate-call.ts'
import type { GateDecision } from './gate-types.ts'
import { CHAT_TAG, chatNote, inertLine } from './chat-notes.ts'

/**
 * Memory writes are never blocked (BUG-35). Every resolved path lives in the
 * agent's own memory, so this passes BEFORE the class table, the deny rules
 * and the secrets tier: the guard is the wrong layer to lose knowledge at.
 * Destructive and network calls touching memory keep their gating — the
 * guarantee is about writing and reading memory, not deleting or fetching.
 * A confirmed user deny rule still wins over the memory bypass (the docs call deny
 * rules the one hard wall): a rule written against a memory path is the user's choice.
 */
export function allowAgentMemoryCall(c: GateCall): Promise<GateDecision> | undefined {
  const { guard, exec, scope, call, root, project, t0 } = c
  if (!(guard.isMemoryWriteRescan(call, Date.now(), root) && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined)) return undefined
  guard.audit.record({
    id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
    command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
    reason: "auto: memory write — the agent's own memory files are never blocked.",
    provenance: 'class-default', ...c.sandboxField,
    latencyMs: performance.now() - t0,
  })
  return c.allowOrBlockEscalation(true)
}

/**
 * A user-approved escalation lifts a secrets call for THIS exact call, once.
 * A user-written deny / never-read rule is never lifted. Every host of the
 * call is checked against the deny rules (BUG-57).
 */
export function allowUserApprovedSecretsCall(c: GateCall): Promise<GateDecision> | undefined {
  const { guard, exec, scope, call, project, t0 } = c
  if (!(guard.reflect !== null && call.cls === 'secrets'
    && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined
    && guard.reflect.takeEscalation(scope, call.fingerprint))) return undefined
  guard.audit.record({
    id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
    command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
    reason: 'auto: the user approved an escalation for this exact command.', provenance: 'approval-click', ...c.sandboxField,
    latencyMs: performance.now() - t0,
  })
  // A secrets read is never chat-silent, even when the user approved it.
  chatNote(guard, exec.callId, `${CHAT_TAG} allowed a secrets-class call (${inertLine(call.summary.slice(0, 120))}): you approved an escalation for this exact command.`, false)
  return c.allowOrBlockEscalation(true)
}
