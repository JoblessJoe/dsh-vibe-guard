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

import { lstatSync, realpathSync } from 'node:fs'
import { classify } from './classifier.ts'
import { PRIOR_APPROVALS_TO_AUTO } from './ledger.ts'
import { capabilityFor } from './capabilities.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from './guard.ts'

export interface GateExec {
  name: string
  callId?: string
  arguments: unknown
  agent?: { session?: { id?: string; header?: { cwd?: string }; append?: (event: string, data: unknown) => void } }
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

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      tool: exec.name,
      command: call.summary,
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

    // Persist through the host session log when one is open. A bare event between
    // turns is crash-tail garbage on reload, so skip the durable write when there
    // is no open turn.
    if (typeof session?.append === 'function') {
      try {
        session.append('vibe-guard/decision', decision)
      } catch {
        /* not turn-enclosed: audit keeps it, the session log does not */
      }
    }

    if (resolution.mode === 'deny') return { kind: 'deny', reason: resolution.reason }
    if (resolution.mode === 'auto') return next()

    // ask. Record the capability the call needs so the UI can show what is being
    // asked for, and remember the call so the answerer can map the outcome back to
    // the exact parsed command and domain. Then hand the decision to the pipeline,
    // which resolves it through ctx.approval and fails closed without an answerer.
    guard.capabilities.grant(exec.name, capabilityFor(call.cls, call.paths[0] ?? host), scope, 'approval')
    if (exec.callId !== undefined) {
      if (host !== null) guard.hostsByCall.set(exec.callId, host)
      guard.fingerprintsByCall.set(exec.callId, call.fingerprint)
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
    const entry = {
      id: req.id ?? req.callId ?? crypto.randomUUID(),
      at: Date.now(),
      tool: req.toolName,
      command: req.reason ?? '',
      outcome: 'approved' as const,
      reason: req.reason ?? 'approved by the answerer',
      provenance: 'approval-click' as const,
    }
    guard.ledger.append(entry, 'approval-click')

    // A network approval is a domain grant for the session.
    const host = guard.hostsByCall.get(req.callId)
    if (host !== undefined) guard.network.allow(scope, host, 'approval')

    // A one-shot approval is NOT a grant: `allowed-once` applies only to that
    // request. A persistent grant appears only after N identical prior approvals
    // (or an explicit user action in the UI) — never from the answerer deciding
    // on its own.
    const fingerprint = guard.fingerprintsByCall.get(req.callId)
    if (fingerprint !== undefined && guard.ledger.countApproval(fingerprint) >= PRIOR_APPROVALS_TO_AUTO) {
      guard.ledger.grant(fingerprint, scope, 'approval')
    }

    return outcome
  }
}
