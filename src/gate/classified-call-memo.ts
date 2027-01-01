import type { VibeGuard } from '../guard/index.ts'
import type { classify } from '../classifier/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'

/**
 * Every classified call remembers its raw command + class, so the answerer can
 * review host-side sandbox escalations that never produced a vibe-guard ask.
 * Capped: a long session drops the oldest entries instead of growing forever.
 */
export function rememberClassifiedCall(
  guard: VibeGuard,
  callId: string | undefined,
  info: { isCommand: boolean; args: Record<string, unknown>; call: ReturnType<typeof classify>; scope: string; root: string },
): void {
  if (callId === undefined) return
  const { isCommand, args, call, scope, root } = info
  guard.commandByCall.set(callId, {
    command: isCommand ? String(args.command ?? '') : call.summary,
    cls: call.cls, scope, fingerprint: call.fingerprint, paths: call.paths, root, opaque: call.opaque,
  })
  if (guard.commandByCall.size >= CALL_MAP_CAP) {
    const oldest = guard.commandByCall.keys().next()
    if (!oldest.done) guard.commandByCall.delete(oldest.value)
  }
}
