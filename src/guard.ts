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
import { Audit, type Decision } from './audit.ts'

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  ledger: Array<{ id: string; at: number; tool: string; command: string; outcome: Outcome; reason: string; provenance: string }>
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
  /** callId → host, so the answerer can map an approval back to the domain it approved. */
  readonly hostsByCall = new Map<string, string>()
  /** callId → fingerprint, so an approval can be recorded against the exact parsed command. */
  readonly fingerprintsByCall = new Map<string, string>()

  constructor(table: ClassTable = DEFAULT_TABLE) {
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table)
  }

  revoke(fingerprint: string): boolean {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint)
  }

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    return {
      mode: this.currentTier(),
      classes: this.policy.table,
      denyList: Object.entries(this.policy.table).filter(([, m]) => m === 'deny').map(([c]) => c),
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      ledger: scope.ledger,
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
   * Apply a tier to the class table. The secrets deny tier is never lifted — a
   * tier of `auto` makes every class auto except secrets.
   */
  applyTier(tier: 'auto' | 'ask' | 'deny'): VibeGuardView {
    this.tier = tier
    for (const cls of Object.keys(this.policy.table)) {
      if (cls === 'secrets') continue
      this.policy.table[cls as keyof typeof this.policy.table] = tier
    }
    return this.view('current')
  }

  currentTier(): 'auto' | 'ask' | 'deny' {
    return this.tier
  }
}
