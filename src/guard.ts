/**
 * The policy core. Plain classes, no cordis dependency — the plugin entry
 * (src/index.ts) is the only file that touches the harness runtime, so the
 * decision path can be driven against the real tools pipeline in tests.
 *
 * @module dsh-vibe-guard/guard
 */

import { Policy, DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { TrustLedger, type Outcome, type Provenance } from './ledger.ts'
import { NetworkGate } from './network.ts'
import { CapabilityRegistry, type Capability } from './capabilities.ts'
import { SECRET_PREFIXES } from './classifier.ts'
import { Audit, type Decision } from './audit.ts'

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  /** The secrets deny tier as paths, not as the word "secrets". */
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  capabilityGrants: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; grantedAt: number; expiresAt: number | null; source: 'user' | 'approval' }>
  pending: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; at: number }>
  ledger: Array<{ id: string; at: number; tool: string; command: string; fingerprint: string; outcome: Outcome; reason: string; provenance: string }>
  decisions: Array<{ id: string; at: number; session: string; tool: string; command: string; fingerprint: string; cls: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}

/** Default capability declaration per tool family. */
export function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  return [{ kind: 'read', target: null }]
}

export class VibeGuard {
  readonly ledger = new TrustLedger()
  readonly network = new NetworkGate()
  readonly capabilities = new CapabilityRegistry()
  readonly audit = new Audit()
  readonly policy: Policy
  /** callId → the open request, so the answerer can map a decision back to the exact parsed command, capability and host. */
  readonly requestsByCall = new Map<string, { tool: string; capability: Capability; scope: string; host: string | null; fingerprint: string }>()

  constructor(table: ClassTable = DEFAULT_TABLE) {
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table)
  }

  revoke(fingerprint: string): boolean {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint)
  }

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    const caps = this.capabilities.view(session)
    return {
      mode: this.currentTier(),
      classes: this.policy.table,
      denyList: SECRET_PREFIXES.map((p) => p),
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      capabilityGrants: caps.grants,
      pending: caps.pending,
      ledger: scope.ledger,
      decisions: this.audit.view(session),
      revoke: (fingerprint: string) => this.revoke(fingerprint),
    }
  }

  /**
   * The tier the user sees. It is the classifier's effective stance, not a
   * permission preset name — a plugin cannot contribute a named preset
   * (`auto` is reserved for the Auto integration, `custom` cannot be persisted).
   */
  /** The tier the user selected. Reported as-is: the secrets deny tier is not the mode. */
  private tier: 'auto' | 'ask' | 'deny' = 'ask'

  /**
   * Apply a tier to the class table. The secrets deny tier is never lifted.
   *
   * `auto` makes every class auto except secrets. `ask` and `deny` share the same
   * class table — they differ in the approval policy, not here: `deny` is the
   * headless stance where the approval policy is `never`, so an ask resolves to a
   * deterministic rejection. A `deny` tier must not deny `ls`: auto classes stay
   * auto.
   */
  applyTier(tier: 'auto' | 'ask' | 'deny'): VibeGuardView {
    this.tier = tier
    for (const cls of Object.keys(this.policy.table)) {
      if (cls === 'secrets') continue
      this.policy.table[cls as keyof typeof this.policy.table] = tier === 'auto' ? 'auto' : DEFAULT_TABLE[cls as keyof ClassTable]
    }
    return this.view('current')
  }

  currentTier(): 'auto' | 'ask' | 'deny' {
    return this.tier
  }
}
