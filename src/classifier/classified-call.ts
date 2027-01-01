import type { EffectClass } from './effect-class.ts'

export interface ClassifiedCall {
  /** The tool the call came from. */
  tool: string
  /** Strictest class across all subcommands. */
  cls: EffectClass
  /** Normalized command AST fingerprint — the scope of an "always allow". */
  fingerprint: string
  /** The normalized command AST without tool, paths and hosts — what a rule action is matched against. */
  commandPart: string
  /** Subcommands the parser split the string into (one unit if unparseable). */
  parts: string[]
  /** Paths the call touches, resolved absolute. */
  paths: string[]
  /** Hosts the call contacts. */
  hosts: string[]
  /** True when every resolved path stays inside the workspace root. */
  insideWorkspace: boolean
  /** True when the parser could not safely split the command. */
  opaque: boolean
  /** Human-readable one-line summary of what the command does. */
  summary: string
}
