import type { EffectClass } from '../classifier/index.ts'
import type { Capability } from '../capabilities.ts'
import type { Provenance } from '../ledger.ts'
import type { Mode } from './class-tables.ts'

export interface Resolution {
  mode: Mode
  reason: string
  /**
   * The agent-facing wording when it differs from `reason` (R2): `reason` is
   * written for the ask tier and the audit log ("ask: ... requires a
   * decision", "the LLM reviewer decides"), which in the auto tier would tell
   * the agent a user decision is pending or that a review happened when
   * neither is true. The policy now carries BOTH wordings instead of the gate
   * regex-rewriting strings across the module boundary. Undefined = the agent
   * faces `reason` unchanged.
   */
  agentReason?: string
  provenance: Provenance
  /** Presentation text for the UI, distinct from the logged reason. */
  displayReason: Record<string, string>
  /** What the agent must do next when the call is not allowed. */
  hint?: string
}

export interface PolicyInput {
  cls: EffectClass
  fingerprint: string
  scope: string
  host: string | null
  /** Every host the call contacts (BUG-57): the allowlist check runs over ALL
   *  of them — a compound command must not hide an unlisted host behind an
   *  allowed one. Falls back to `host` when not supplied. */
  hosts?: string[]
  tool: string
  command: string
  /** The capability THIS call needs, so a grant is checked against what was granted. */
  capability?: Capability
  /** Resolved target path, for a path-prefix rule. */
  path?: string | null
  /** R7: EVERY resolved path of the call — a deny rule matches on any of them. */
  paths?: string[]
  /** The action a rule is keyed on: class name or normalized command AST. */
  ruleAction?: string
  /** Normalized command part of this call, matched against a rule action. */
  commandPart?: string
  /** True when the command could not be parsed (variables, substitution, a `-c` payload). */
  opaque?: boolean
  /** True when every resolved path stays inside the workspace root. */
  insideWorkspace?: boolean
  /** The user's latest message asked for web research (user-sourced text only). */
  webResearch?: boolean
  /** The project key (workspace root) for `scope: 'project'` rules. */
  project?: string
}
