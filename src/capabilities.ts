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

export const CAPABILITY_TTL_MS = 24 * 60 * 60 * 1000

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

  grant(tool: string, capability: Capability, scope: string, source: 'user' | 'approval'): ActiveGrant {
    const key = `${scope}\u0000${tool}\u0000${capability.kind}\u0000${capability.target ?? '*'}`
    const g: ActiveGrant = {
      tool,
      capability,
      scope,
      grantedAt: Date.now(),
      expiresAt: CAPABILITY_TTL_MS === null ? null : Date.now() + CAPABILITY_TTL_MS,
      source,
    }
    this.grants.set(key, g)
    return g
  }

  revoke(fingerprint: string): boolean {
    let removed = false
    for (const key of [...this.grants.keys()]) {
      if (key.endsWith(`\u0000${fingerprint}`)) {
        this.grants.delete(key)
        removed = true
      }
    }
    return removed
  }

  view(scope: string): { declared: DeclaredTool[]; grants: ActiveGrant[]; pending: PendingRequest[] } {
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
