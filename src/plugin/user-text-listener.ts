import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import type { UserTextTracker } from '../user-text.ts'
import type { TelemetryConfig } from '../telemetry/telemetry.ts'
import { setCapped } from '../consts.ts'

/**
 * The user's own words, as they enter the Session log. User-sourced kinds
 * count: `user` (typed) and `user-question-reply` (the answer to an
 * ask_user_question, BUG-69) — text from a file, a tool result, or a web
 * page is injected content and is rejected.
 * After a restart a restored session's log fires no `session/event`; replay it
 * from the stored log on first read so earlier requests stay visible.
 */
export function installUserTextListener(
  ctx: Context,
  core: VibeGuard,
  userText: UserTextTracker,
  pinProjectRules: (scope: string) => void,
  telemetryConfig: TelemetryConfig | undefined,
): void {
  const telemetryNoted = new Map<string, boolean>()
  userText.loader = (sessionId) => {
    const s = (ctx as any).sessions?.get?.(sessionId)
    const evs: any[] = typeof s?.snapshotEvents === 'function' ? s.snapshotEvents() : []
    return evs.filter((e) => e?.type === 'user/message').map((e) => e.data)
  }
  ctx.on('session/event', (session: any, event: any) => {
    if (event?.type !== 'user/message') return
    // No session id → nothing to key on: recording under '' would pollute a
    // bucket no decision ever reads (review B4). The tracker itself validates
    // the message shape (user-sourced kinds only, structured content
    // flattened) — unusable text is skipped, never stored as garbage.
    const sessionId = typeof session?.id === 'string' ? session.id : ''
    if (sessionId === '') return
    const stored = userText.record(sessionId, event.data)
    core.touchSession(sessionId) // global notices (rulesheet edits, …) count from here on
    core.catchUpGlobalEvents(sessionId) // R24: session-less events this log missed
    core.flushPendingNotices(sessionId) // B2: notices the last turn never delivered go into the trajectory
    pinProjectRules(sessionId)
    // Telemetry is ON by default and stores commands: say so, once per session, in the chat.
    if (core.telemetry !== null && !telemetryNoted.has(sessionId)) {
      setCapped(telemetryNoted, sessionId, true)
      core.notify(sessionId, `[vibe-guard] telemetry is on: every guard decision (commands with obvious secrets masked) is stored locally in ${core.telemetry.dbPath} for ${telemetryConfig?.retentionDays ?? 30} days. Nothing is uploaded; set telemetry.enabled: false (the default) to turn it off.`)
    }
    // BUG-69: a new user message — including an answer to a question the agent
    // asked — can authorize a call an earlier review refused. Drop the cached
    // `ask` verdicts so a retry gets a fresh review with the new authority
    // instead of bouncing off a refusal decided before the user said yes.
    if (stored) core.reflect?.invalidateAsks(sessionId)
  })
}
