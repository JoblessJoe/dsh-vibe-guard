/**
 * Outcome resolution. Precedence is fixed: deny > ledger > class default.
 *
 * A class set to `auto` can never lift the secrets deny tier or a network domain
 * that is not on the allowlist.
 *
 * @module dsh-vibe-guard/policy
 */

import { normalizeHost, type EffectClass } from './classifier.ts'
import type { Provenance, TrustLedger } from './ledger.ts'
import { capabilityFor, type Capability, type CapabilityRegistry } from './capabilities.ts'
import { NetworkGate, suggestedAlternative } from './network.ts'

export type Mode = 'auto' | 'ask' | 'deny'

/** Per-class tri-state override, user-configurable. */
export type ClassTable = Record<EffectClass, Mode>

export const DEFAULT_TABLE: ClassTable = {
  'read-only': 'auto',
  'workspace-write': 'auto',
  exec: 'ask',
  'outside-workspace': 'ask',
  network: 'ask',
  destructive: 'ask',
  secrets: 'deny',
}

export interface Resolution {
  mode: Mode
  reason: string
  provenance: Provenance
  /** Presentation text for the UI, distinct from the logged reason. */
  displayReason: Record<string, string>
}

export interface PolicyInput {
  cls: EffectClass
  fingerprint: string
  scope: string
  host: string | null
  tool: string
  command: string
  /** The capability THIS call needs, so a grant is checked against what was granted. */
  capability?: Capability
}

export class Policy {
  table: ClassTable
  private ledger: TrustLedger
  private network: NetworkGate
  private capabilities: CapabilityRegistry

  constructor(ledger: TrustLedger, network: NetworkGate, capabilities: CapabilityRegistry, table: ClassTable = DEFAULT_TABLE) {
    this.table = { ...table }
    this.ledger = ledger
    this.network = network
    this.capabilities = capabilities
  }

  /**
   * Resolve one call. Deny tier first — nothing can override it.
   */
  resolve(input: PolicyInput): Resolution {
    // 1. Hard deny tier, never upgradable.
    if (input.cls === 'secrets') {
      const reason = `deny tier: ${input.command} touches a secrets path. This class cannot be overridden by an allow rule, a grant, or a hook.`
      return { mode: 'deny', reason, provenance: 'deny-tier', displayReason: { en: reason } }
    }

    // 2. Network default-deny. An unlisted domain is not a grant, even if the
    //    class is set to auto. A listed domain resolves to auto — the allowlist
    //    entry is itself user-sourced evidence.
    if (input.cls === 'network' && input.host !== null) {
      if (!this.network.allowed(input.scope, input.host)) {
        const alt = suggestedAlternative(input.command)
        const reason = `network: ${input.host} is not on this session's domain allowlist (default-deny). Sanctioned alternative: ${alt}`
        return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason } }
      }
      const grant = this.network.view(input.scope).find((g) => g.domain === normalizeHost(input.host))
      const reason = `auto: domain ${input.host} is on the session allowlist (granted ${new Date(grant?.grantedAt ?? 0).toISOString()} by ${grant?.source ?? 'user'}).`
      return { mode: 'auto', reason, provenance: grant?.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 3. Ledger: only user-sourced evidence can downgrade ask to auto.
    const grant = this.ledger.lookup(input.fingerprint, input.scope)
    if (grant !== undefined) {
      const reason = `auto: user-sourced grant for the exact parsed command (scope ${input.scope}, expires ${new Date(grant.expiresAt ?? 0).toISOString()}).`
      return { mode: 'auto', reason, provenance: grant.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 4. Capability grant, checked against the capability THIS call needs — a
    // tool-wide `read` grant must not auto-allow a destructive call.
    const needed = input.capability ?? capabilityFor(input.cls, input.host ?? null)
    const capGrant = this.capabilities.granted(input.tool, needed, input.scope)
    if (capGrant !== undefined) {
      const reason = `auto: capability grant ${capGrant.capability.kind} for tool "${input.tool}" (granted ${new Date(capGrant.grantedAt).toISOString()}).`
      return { mode: 'auto', reason, provenance: capGrant.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 4. Class default.
    const mode = this.table[input.cls] ?? 'ask'
    const reason = mode === 'auto'
      ? `auto: class "${input.cls}" is auto-allowed by the mode table.`
      : mode === 'deny'
        ? `deny: class "${input.cls}" is set to deny.`
        : `ask: class "${input.cls}" requires a decision.`
    return { mode, reason, provenance: 'class-default', displayReason: { en: reason } }
  }
}
