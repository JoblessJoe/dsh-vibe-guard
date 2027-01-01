import type { VibeGuard } from '../guard/index.ts'
import { logWarn } from '../log.ts'

/**
 * The user's typed messages for a review, following subagent lineage (2026-12-17). A subagent session has NO user messages of its own — the user
 * never talks to it — so the reviewer's only authority was the agent's own
 * untrusted claims and it blocked task work ("no user request is visible";
 * 14 false blocks in one week of telemetry). The harness records the creating
 * session in `header.parentSession`, so walk that chain and use the closest
 * ancestor's user text, labeled as task context. Only user-sourced text ever
 * reaches the reviewer (the tracker filters), so the trust rule holds: agent
 * prose and tool outputs are still never shown.
 */
export function userMessagesFor(
  guard: VibeGuard,
  sessionId: string,
  session: { header?: { parentSession?: string } } | undefined,
  limit = 10,
): { userMessages: string[]; taskContext: boolean } {
  const direct = guard.userText?.recent(sessionId, limit) ?? []
  if (direct.length > 0 || session === undefined || session.header?.parentSession === undefined) {
    return { userMessages: direct, taskContext: false }
  }
  let cursor: { header?: { parentSession?: string } } | undefined = session
  const seen = new Set<string>([sessionId])
  while (cursor !== undefined && cursor.header?.parentSession !== undefined) {
    const parent = cursor.header.parentSession
    if (seen.has(parent)) break
    seen.add(parent)
    const messages = guard.userText?.recent(parent, limit) ?? []
    if (messages.length > 0) return { userMessages: messages, taskContext: true }
    try {
      cursor = guard.sessionById?.(parent)
    } catch (e) { logWarn('gate', `parent session lookup failed (${parent})`, e); cursor = undefined }
  }
  return { userMessages: direct, taskContext: false }
}
