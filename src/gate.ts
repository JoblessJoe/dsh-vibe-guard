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

import { classify, resolvePath } from './classifier.ts'
import { PRIOR_APPROVALS_TO_AUTO } from './ledger.ts'
import { capabilityFor } from './capabilities.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from './guard.ts'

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

/**
 * Build the listener. `next()` is the pipeline's terminal default, which allows.
 * The pipeline itself resolves `ask` through ctx.approval; the gate does not.
 */
export function createGate(guard: VibeGuard) {
  return async function gate(exec: GateExec, next: () => Promise<GateDecision>): Promise<GateDecision> {
    if (exec.signal?.aborted) return { kind: 'cancel' }

    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    if (!isCommand && !isPath) return next()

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
