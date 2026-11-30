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
import { capabilityFor } from './capabilities.ts'
import type { VibeGuardService } from './index.ts'

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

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
export function createGate(guard: VibeGuardService) {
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
    // asked for, then hand the decision to the pipeline, which resolves it through
    // ctx.approval and fails closed when no answerer is composed.
    guard.capabilities.grant(exec.name, capabilityFor(call.cls, call.paths[0] ?? host), scope, 'approval')

    return { kind: 'ask', reason: resolution.reason, displayReason: resolution.displayReason }
  }
}

/**
 * Mirror of the pipeline's ask resolution, exposed so the fail-closed behaviour is
 * testable without a cordis runtime. `allowed-once` proceeds; the three non-grants
 * deny with distinct reasons so the model can tell a human "no" from an absent
 * approval channel. A missing approval service denies — the gate never assumes a
 * channel exists.
 */
export async function resolveAsk(
  guard: VibeGuardService,
  exec: GateExec,
  ask: { kind: 'ask'; reason?: string; displayReason?: Record<string, string> },
  approval?: { request: (req: unknown) => Promise<string> },
): Promise<GateDecision> {
  if (approval === undefined) {
    return { kind: 'deny', reason: `${ask.reason ?? 'approval required'} (no approval channel available — fail closed)` }
  }
  const session = exec.agent?.session
  const scope = session?.id ?? 'session:anonymous'
  const outcome = await approval.request({
    agent: exec.agent,
    toolName: exec.name,
    callId: exec.callId,
    ...ask.reason !== undefined ? { reason: ask.reason } : {},
    ...ask.displayReason !== undefined ? { displayReason: ask.displayReason } : {},
    signal: exec.signal,
  })

  switch (outcome) {
    case 'allowed-once': {
      const session = exec.agent?.session
      const args = (exec.arguments ?? {}) as Record<string, unknown>
      const call = classify(exec.name, args, session?.header?.cwd ?? process.cwd(), (p) => resolvePath(p))
      guard.ledger.append({
        id: exec.callId ?? crypto.randomUUID(),
        at: Date.now(),
        tool: exec.name,
        command: call.summary,
        outcome: 'approved',
        reason: ask.reason ?? 'approved',
        provenance: 'approval-click',
      }, 'approval-click')
      if (call.cls === 'network' && call.hosts[0] !== undefined) guard.network.allow(scope, call.hosts[0], 'approval')
      return { kind: 'allow' }
    }
    case 'rejected': return { kind: 'deny', reason: `the user rejected tool "${exec.name}"` }
    case 'cancelled': return { kind: 'cancel' }
    default: return { kind: 'deny', reason: `no approval channel is available for tool "${exec.name}"` }
  }
}
