import type { VibeGuard } from '../guard/index.ts'
import { CHAT_TAG } from './chat-notes.ts'
import type { GateExec } from './gate-types.ts'

/**
 * The guard is inert for a session whose sandbox is not the Vibe Guard preset.
 * Say so ONCE per session instead of letting the user assume they are guarded
 * (T22), and leave one cheap audit row per call (R14): standing down is not
 * going silent.
 */
export function recordStandDown(guard: VibeGuard, exec: GateExec, args: Record<string, unknown>, scope: string): void {
  if (!guard.inertNoted.has(scope)) {
    guard.inertNoted.add(scope)
    guard.emit('guard-inert', scope, { reason: 'host sandbox is not workspace-write', tool: exec.name },
      `${CHAT_TAG} not guarding this session: its sandbox is not workspace-write, so Vibe Guard stands down.`)
  }
  guard.audit.record({
    id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
    command: String(args.command ?? args.file_path ?? args.path ?? '').slice(0, 2000), fingerprint: '', cls: 'unclassified',
    outcome: 'auto', reason: 'auto: not classified — this session\'s sandbox is not the Vibe Guard preset, so the guard stood down.', provenance: 'guard-inert',
  })
}
