import { capabilityFor } from '../capabilities.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { RULE_TOOL, RULESHEET_TOOL } from '../classifier/index.ts'
import type { RuleEffect, RuleScope } from '../rules.ts'
import type { Resolution } from '../policy/index.ts'
import type { DecisionRow } from './decision-row.ts'
import type { GateCall } from './gate-call.ts'
import type { GateDecision } from './gate-types.ts'
import { ruleTargetPath } from './rule-target.ts'

/**
 * ask. Record the capability the call NEEDS as a pending request — not a
 * grant. A grant exists only after a user-sourced decision; recording one at
 * ask time would let the gate answer on the pipeline's behalf. The pending
 * request is what the UI shows while the question is open. There is no
 * `Session.append(event, data)` seam in the harness, so the audit stays
 * in-process and the host's own `approval/asked` + `approval/decided` pair is
 * the durable record.
 */
export function askUser(c: GateCall, decision: DecisionRow, resolution: Resolution): GateDecision {
  const { guard, exec, call } = c
  if (exec.callId !== undefined) recordPendingRequest(c, exec.callId)
  guard.audit.record(decision)
  return { kind: 'ask', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(), displayReason: resolution.displayReason }
}

function recordPendingRequest(c: GateCall, callId: string): void {
  const { guard, exec, scope, call } = c
  const host = call.hosts[0] ?? null
  const capability = capabilityFor(call.cls, call.paths[0] ?? host)
  guard.requestsByCall.set(callId, { tool: exec.name, capability, scope, host, fingerprint: call.fingerprint })
  if (guard.requestsByCall.size >= CALL_MAP_CAP) {
    const oldest = guard.requestsByCall.keys().next()
    if (!oldest.done) guard.requestsByCall.delete(oldest.value)
  }
  guard.capabilities.request(exec.name, capability, scope, callId)
  if (exec.name === RULE_TOOL) proposeRule(c, callId)
  if (exec.name === RULESHEET_TOOL) proposeRulesheet(c, callId)
}

/** A rule call records a PROPOSAL while the question is open. It is not authority: only the answerer, on a confirmed call, writes it. */
function proposeRule(c: GateCall, callId: string): void {
  const { guard, args, scope, root, project } = c
  const ruleScope = String(args.scope ?? 'session') as RuleScope
  const rule = guard.rules.propose({
    action: String(args.action ?? ''),
    target: ruleTargetPath(args, root),
    effect: String(args.effect ?? 'allow') as RuleEffect,
    scope: ruleScope,
    // A project rule keys on the workspace root so it applies across the
    // sessions of this checkout; a session rule keys on the session.
    scopeKey: ruleScope === 'project' ? project : scope,
    expiresAt: typeof args.ttl === 'number' ? Date.now() + args.ttl * 1000 : null,
    text: String(args.text ?? ''),
    // The agent's phrasing, kept separate from the user's wording.
    request: String(args.text ?? ''),
    sessionId: scope,
  })
  guard.rulesByCall.set(callId, rule.id)
  if (guard.requestsByCall.get(callId) !== undefined) guard.requestsByCall.get(callId)!.ruleId = rule.id
}

/**
 * A rulesheet call records its proposed sections the same way: no authority
 * until the answerer confirms. Sections are capped where they are read.
 */
function proposeRulesheet(c: GateCall, callId: string): void {
  const { guard, args } = c
  const lines = (v: unknown): string[] => Array.isArray(v)
    ? v.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim())
    : []
  guard.rulesheetProposalsByCall.set(callId, {
    allow: lines(args.allow),
    deny: lines(args.deny),
    environment: lines(args.environment),
  })
  // Flag the request: a rulesheet write is a user-confirmation flow at
  // EVERY tier (rule-write is never auto-decided), like a rule proposal.
  if (guard.requestsByCall.get(callId) !== undefined) guard.requestsByCall.get(callId)!.rulesheet = true
}
