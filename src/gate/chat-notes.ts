import type { VibeGuard } from '../guard/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'

/**
 * The chat feedback marker (2026-12-26): a small deterministic line the
 * post-execute rewriter appends to the tool result of every call the guard
 * decided, so the agent AND the user see what happened — an allowed flagged
 * call runs with a visible `[vibe-guard] reviewer allowed ...` line, and a
 * block carries the `[vibe-guard] blocked` marker next to the classifier's
 * reason. Only calls the gate flagged/reviewed or blocked get a note; plain
 * unflagged calls pass through with nothing appended. The line lives in the
 * tool result (per-call chatNotes, consumed once), never in the system prompt.
 */
export const CHAT_TAG = '[vibe-guard]'

/** Record one chat feedback line for a callId (capped, oldest drops first). */
export function chatNote(guard: VibeGuard, callId: string | undefined, text: string, blocked: boolean): void {
  if (callId === undefined) return
  // LOW-11: `>=` BEFORE the insert, so the steady state is exactly CALL_MAP_CAP
  // (the old `> CAP` let every capped map sit at CAP+1).
  if (guard.chatNotes.size >= CALL_MAP_CAP) {
    const oldest = guard.chatNotes.keys().next()
    if (!oldest.done) guard.chatNotes.delete(oldest.value)
  }
  guard.chatNotes.set(callId, { text, blocked })
}

/** Add a line to a call's existing allow note (or start one); a block note is left alone. */
export function chatNoteAppend(guard: VibeGuard, callId: string | undefined, text: string): void {
  if (callId === undefined) return
  const prior = guard.chatNotes.get(callId)
  if (prior?.blocked === true) return
  chatNote(guard, callId, prior === undefined ? text : `${prior.text}\n${text}`, false)
}

/** Seconds with one decimal, for the reviewer timing in the feedback line. */
export function secs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
}

/** The reviewer's one-sentence reason as a quoted dash clause; '' when it gave none. */
const REASON_QUOTE_CAP = 160
/** R17: agent-sourced text embedded in a guard line must stay one line and cannot carry the marker. */
export function inertLine(text: string): string {
  return String(text).replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ').split(CHAT_TAG).join('[vibe-guard ]')
}

export function reasonClause(reason: string | null | undefined): string {
  if (reason === null || reason === undefined || reason.trim() === '') return ''
  const capped = inertLine(reason.trim())
  const shown = capped.length > REASON_QUOTE_CAP ? `${capped.slice(0, REASON_QUOTE_CAP - 1).trimEnd()}…` : capped
  return ` — "${shown}"`
}
