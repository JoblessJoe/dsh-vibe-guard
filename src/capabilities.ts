/**
 * Capability declaration.
 *
 * Each tool declares `read` / `write:<path>` / `net:<domains>` / `exec` at
 * registration. Grants are per-session, shown in the UI, and every decision is
 * logged to the audit. Grants are scope-limited with expiry; any change of host,
 * service, or flag re-asks.
 *
 * @module dsh-vibe-guard/capabilities
 */

export type CapabilityKind = 'read' | 'write' | 'net' | 'exec'

export interface Capability {
  kind: CapabilityKind
  /** Target path for `write`, domain for `net`, null for `read`/`exec`. */
  target: string | null
}

export interface DeclaredTool {
  name: string
  capabilities: Capability[]
}

export interface ActiveGrant {
  tool: string
  capability: Capability
  scope: string
  /** The command fingerprint this grant was approved for, when it came from an
   *  approval of an exact command (BUG-63: revoke-by-fingerprint keys on this). */
  fingerprint?: string
  grantedAt: number
  expiresAt: number | null
  source: 'user' | 'approval'
}

/** An open question: what the call needs, before anyone has decided. Not authority. */
export interface PendingRequest {
  tool: string
  capability: Capability
  scope: string
  callId: string | undefined
  at: number
}

import { GRANT_TTL_MS } from './consts.ts'

/**
 * Capability grants and pending asks share the ONE grant TTL (consts.ts):
 * it was a second copy of ledger.ts's 24h (code review 2026-12-26). Kept as
 * an alias so existing importers keep working.
 */
export const CAPABILITY_TTL_MS: number | null = GRANT_TTL_MS

export class CapabilityRegistry {
  private declared = new Map<string, DeclaredTool>()
  private grants = new Map<string, ActiveGrant>()
  private pending = new Map<string, PendingRequest>()

  /** Whether a tool already has a declaration. */
  has(name: string): boolean {
    return this.declared.has(name)
  }

  /** Register one tool's declaration. Called at tool registration time. */
  declare(name: string, capabilities: Capability[]): DeclaredTool {
    const entry = { name, capabilities }
    this.declared.set(name, entry)
    return entry
  }

  /** Record an open ask. This is presentation state for the UI, not a grant: the
   * gate must not answer on the pipeline's behalf, so nothing here can make a
   * later call auto-pass. */
  request(tool: string, capability: Capability, scope: string, callId: string | undefined): PendingRequest {
    const r: PendingRequest = { tool, capability, scope, callId, at: Date.now() }
    this.pending.set(`${scope}\u0000${callId ?? r.at}`, r)
    return r
  }

  /** Close an open request once the answerer has decided. */
  settle(scope: string, callId: string | undefined): void {
    if (callId === undefined) return
    this.pending.delete(`${scope}\u0000${callId}`)
  }

  /**
   * Whether the call's capability is already granted for this session.
   * A change of target (host, service, flag) produces a different key, so it
   * re-asks instead of inheriting a broader grant.
   */
  granted(tool: string, capability: Capability, scope: string): ActiveGrant | undefined {
    const key = `${scope}\u0000${tool}\u0000${capability.kind}\u0000${capability.target ?? '*'}`
    const g = this.grants.get(key)
    if (g === undefined) return undefined
    if (g.expiresAt !== null && g.expiresAt < Date.now()) {
      this.grants.delete(key)
      return undefined
    }
    return g
  }

  grant(tool: string, capability: Capability, scope: string, source: 'user' | 'approval', fingerprint?: string): ActiveGrant {
    const key = `${scope}\u0000${tool}\u0000${capability.kind}\u0000${capability.target ?? '*'}`
    const g: ActiveGrant = {
      tool,
      capability,
      scope,
      fingerprint,
      grantedAt: Date.now(),
      expiresAt: CAPABILITY_TTL_MS === null ? null : Date.now() + CAPABILITY_TTL_MS,
      source,
    }
    this.grants.set(key, g)
    return g
  }

  /**
   * Revoke by the fingerprint the grant was approved for (BUG-63: the old
   * key-suffix match could never hit — grant keys carry no fingerprint — so
   * capability grants were effectively unrevocable through this path).
   * Legacy behaviour kept as a fallback: a grant whose TARGET equals the
   * fingerprint is still removed.
   */
  revoke(fingerprint: string): boolean {
    let removed = false
    for (const [key, g] of [...this.grants]) {
      if (g.fingerprint === fingerprint || key.endsWith(`\u0000${fingerprint}`)) {
        this.grants.delete(key)
        removed = true
      }
    }
    return removed
  }

  /** Drop expired grants and stale pending asks (review B10): presentation
   *  state must not accumulate in a long-lived process. */
  private sweep(now = Date.now()): void {
    for (const [key, g] of this.grants) {
      if (g.expiresAt !== null && g.expiresAt < now) this.grants.delete(key)
    }
    for (const [key, p] of this.pending) {
      if (now - p.at >= CAPABILITY_TTL_MS) this.pending.delete(key)
    }
  }

  view(scope: string): { declared: DeclaredTool[]; grants: ActiveGrant[]; pending: PendingRequest[] } {
    this.sweep()
    return {
      declared: [...this.declared.values()],
      grants: [...this.grants.values()].filter((g) => g.scope === scope),
      pending: [...this.pending.values()].filter((p) => p.scope === scope),
    }
  }
}

/** Derive the capability a concrete call needs. */
export function capabilityFor(cls: string, target: string | null): Capability {
  if (cls === 'network') return { kind: 'net', target }
  if (cls === 'workspace-write' || cls === 'outside-workspace') return { kind: 'write', target }
  if (cls === 'exec' || cls === 'destructive') return { kind: 'exec', target }
  return { kind: 'read', target }
}
