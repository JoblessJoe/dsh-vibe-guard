/**
 * The vibe-check stage: one ordered pre-execute listener.
 *
 * Kept separate from the cordis wiring so the decision path can be tested without
 * a runtime. Precedence inside the listener:
 *
 *   deny?  → {kind:'deny'}
 *   ledger hit (user-sourced)? → {kind:'allow'}
 *   class default auto? → {kind:'allow'}
 *   else → {kind:'ask'}   (resolved by ctx.approval; fails closed without an answerer)
 *
 * @module dsh-vibe-guard/gate
 */

import { classify, resolvePath, RULE_TOOL } from './classifier.ts'
import { PRIOR_APPROVALS_TO_AUTO } from './ledger.ts'
import { capabilityFor } from './capabilities.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from './guard.ts'
import type { RuleEffect, RuleScope } from './rules.ts'
import { resolve as pathResolve } from 'node:path'

export interface GateExec {
  name: string
  callId?: string
  arguments: unknown
  agent?: { session?: { id?: string; header?: { cwd?: string } } }
  signal?: AbortSignal
}

export type GateDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'ask'; reason?: string; displayReason?: Record<string, string> }

/** Resolve a path and reject a symlinked root, matching how sandbox-policy does it. */
export function resolvePath(p: string, home = process.env.HOME ?? ''): string {
  const expanded = p.startsWith('~') ? (home + p.slice(1)) : p
  const abs = expanded.startsWith('/') ? expanded : `/${expanded}`
  try {
    if (lstatSync(abs).isSymbolicLink()) return realpathSync(abs)
  } catch {
    /* not present yet — resolve textually, which is what the deny check needs */
  }
  return abs
}

/** Resolve a rule target to an absolute path for the deny match. */
function ruleTargetPath(args: Record<string, unknown>, root: string): string | null {
  const raw = typeof args.target === 'string' ? args.target.trim() : ''
  if (raw === '') return null
  if (raw.startsWith('/') || raw.startsWith('~')) return resolvePath(raw)
  return resolvePath(pathResolve(root, raw))
}

/**
 * Build the listener. `next()` is the pipeline's terminal default, which allows.
 * The pipeline itself resolves `ask` through ctx.approval; the gate does not.
 */
export function createGate(guard: VibeGuard) {
  return async function gate(exec: GateExec, next: () => Promise<GateDecision>): Promise<GateDecision> {
    if (exec.signal?.aborted) return { kind: 'cancel' }

    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    // The rule tool is gated too: its own class is rule-write and can never be
    // auto-allowed, so a rule proposal always reaches the user.
    const isRule = exec.name === RULE_TOOL
    if (!isCommand && !isPath && !isRule) return next()

    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const session = exec.agent?.session
    const root = session?.header?.cwd ?? process.cwd()
    const call = classify(exec.name, args, root, (p) => resolvePath(p))
    const scope = session?.id ?? 'session:anonymous'
    const host = call.hosts[0] ?? null
    const capability = capabilityFor(call.cls, call.paths[0] ?? host)

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      tool: exec.name,
      command: call.summary,
      capability,
      // A rule is keyed on its action and its resolved target, so a deny rule for
      // folder x covers a write inside x from any tool.
      path: isRule ? ruleTargetPath(args, root) : (call.paths[0] ?? null),
      ruleAction: isRule ? String(args.action ?? '') : call.fingerprint,
      commandPart: call.commandPart,
    })

    const decision = {
      id: exec.callId ?? crypto.randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      fingerprint: call.fingerprint,
      cls: call.cls,
      outcome: resolution.mode === 'auto' ? 'auto' : resolution.mode === 'deny' ? 'deny' : 'ask',
      reason: resolution.reason,
      provenance: resolution.provenance,
    }
    guard.audit.record(decision)

    if (resolution.mode === 'deny') return { kind: 'deny', reason: resolution.reason }
    if (resolution.mode === 'auto') return next()

    // ask. Record the capability the call NEEDS as a pending request — not a
    // grant. A grant exists only after a user-sourced decision; recording one at
    // ask time would let the gate answer on the pipeline's behalf. The pending
    // request is what the UI shows while the question is open. There is no
    // `Session.append(event, data)` seam in the harness, so the audit stays
    // in-process and the host's own `approval/asked` + `approval/decided` pair is
    // the durable record.
    if (exec.callId !== undefined) {
      guard.requestsByCall.set(exec.callId, { tool: exec.name, capability, scope, host, fingerprint: call.fingerprint })
      guard.capabilities.request(exec.name, capability, scope, exec.callId)
      // A rule call records a PROPOSAL while the question is open. It is not
      // authority: only the answerer, on a confirmed call, writes it.
      if (isRule) {
        const rule = guard.rules.propose({
          action: String(args.action ?? ''),
          target: ruleTargetPath(args, root),
          effect: String(args.effect ?? 'allow') as RuleEffect,
          scope: String(args.scope ?? 'session') as RuleScope,
          scopeKey: scope,
          expiresAt: typeof args.ttl === 'number' ? Date.now() + args.ttl * 1000 : null,
          text: String(args.text ?? ''),
          // The agent's phrasing, kept separate from the user's wording.
          request: String(args.text ?? ''),
          sessionId: scope,
        })
        guard.rulesByCall.set(exec.callId, rule.id)
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.ruleId = rule.id
      }
    }

    return { kind: 'ask', reason: resolution.reason, displayReason: resolution.displayReason }
  }
}

/**
 * Answerer observer. The pipeline resolves `ask` through ctx.approval, so the gate
 * itself cannot see the outcome — but the documented answerer seam is the
 * `approval/request` waterfall, and a listener there can record what was decided
 * before delegating to the terminal answerer.
 *
 * This is the only path that can append to the trust ledger: the plugin observes a
 * user-sourced decision, it never creates one.
 */
export function createAnswerer(guard: VibeGuard) {
  return async function answerer(req: any, next: () => Promise<string>): Promise<string> {
    const outcome = await next()
    if (outcome !== 'allowed-once') return outcome

    const session = req.agent?.session
    const scope = session?.id ?? 'session:anonymous'
    const request = guard.requestsByCall.get(req.callId)
    const entry = {
      id: req.id ?? req.callId ?? crypto.randomUUID(),
      at: Date.now(),
      tool: req.toolName,
      command: req.reason ?? '',
      fingerprint: request?.fingerprint ?? '',
      outcome: 'approved' as const,
      reason: req.reason ?? 'approved by the answerer',
      provenance: 'approval-click' as const,
    }
    guard.ledger.append(entry, 'approval-click')
    guard.capabilities.settle(scope, req.callId)
    if (req.callId !== undefined) guard.requestsByCall.delete(req.callId)

    if (request === undefined) return outcome

    // A confirmed rule call is the only path that writes a rule. The user's own
    // wording becomes the rule text; the agent's phrasing stays as the request.
    if (request.ruleId !== undefined && req.callId !== undefined) {
      const id = guard.rulesByCall.get(req.callId)
      const rule = id !== undefined ? guard.rules.view().find((r) => r.id === id) : undefined
      if (rule !== undefined) {
        const wording = guard.userText?.wordingOf(scope, rule.text) ?? rule.text
        guard.rules.confirm(rule.id, scope, wording)
      }
    }

    // A network approval is a domain grant for the session.
    if (request.host !== null) guard.network.allow(scope, request.host, 'approval')

    // A one-shot approval is NOT a grant: `allowed-once` applies only to that
    // request. A persistent grant appears only after N identical prior approvals
    // (or an explicit user action in the UI) — never from the answerer deciding
    // on its own.
    if (guard.ledger.countApproval(request.fingerprint) >= PRIOR_APPROVALS_TO_AUTO) {
      guard.ledger.grant(request.fingerprint, scope, 'approval')
      guard.capabilities.grant(request.tool, request.capability, scope, 'approval')
    }

    return outcome
  }
}
