import type { Capability } from '../capabilities.ts'

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

/**
 * The scope the status tool reads. The audit is keyed by the real Session id, so
 * defaulting to 'current' made the decision log read as empty for every call — the
 * tool can read its own execution context instead of hoping the agent passes its id.
 */
export function statusScope(args: Record<string, unknown>, exec?: { agent?: { session?: { id?: string } } }): string {
  return typeof args.session === 'string' ? args.session : (exec?.agent?.session?.id ?? 'current')
}

/** Default capability declaration per tool family. */
export function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  return [{ kind: 'read', target: null }]
}
