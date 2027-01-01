import type { Outcome } from '../ledger.ts'
import type { Rule } from '../rules.ts'

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  /** The secrets paths (classified `secrets`, routed to the reviewer), not the word "secrets". */
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  capabilityGrants: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; grantedAt: number; expiresAt: number | null; source: 'user' | 'approval' }>
  pending: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; at: number }>
  /** User rules: confirmed ones are authority, proposed ones are only a request. */
  rules: Rule[]
  /** The user's editable rulesheet sections (stored free-text lines). */
  rulesheet: { allow: string[]; deny: string[]; environment: string[] }
  ledger: Array<{ id: string; at: number; tool: string; command: string; fingerprint: string; outcome: Outcome; reason: string; provenance: string }>
  decisions: Array<{ id: string; at: number; session: string; tool: string; command: string; fingerprint: string; cls: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}
