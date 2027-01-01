import type { VibeGuard } from '../guard/index.ts'
import { CHAT_TAG } from './chat-notes.ts'

/**
 * The reviewer backstop (failure streak / session cap) just switched this session
 * to "reviewer off": say so ONCE, at the moment it happens, not only on the next
 * blocked call (T14).
 */
export function noteBackstop(guard: VibeGuard, scope: string): void {
  const why = guard.reflect?.unavailableReason(scope) ?? null
  if (why === null || guard.backstopNoted.has(scope)) return
  guard.backstopNoted.add(scope)
  guard.emit('review-backstop-tripped', scope, { reason: why },
    `${CHAT_TAG} auto-review is now off for this session (${why}); flagged calls are blocked without review until the reviewer recovers (failures retry on their own; the review limit only resets in a new session).`)
}
