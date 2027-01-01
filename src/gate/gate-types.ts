

export interface GateExec {
  name: string
  callId?: string
  arguments: unknown
  agent?: { session?: { id?: string; header?: { cwd?: string; parentSession?: string }; requestHeader?: () => unknown } }
  signal?: AbortSignal
  /** Set by aliasTool: the harness tool the agent really called, and every path it names (R13). */
  aliasOf?: string
  paths?: string[]
}

export type GateDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'cancel' }
  | { kind: 'ask'; reason?: string; displayReason?: Record<string, string> }
