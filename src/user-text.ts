/**
 * Which text is user-sourced.
 *
 * A rule may only be written from the user's own words. Text that arrived through
 * a file, a tool result, or a web page is injected content and must not create
 * authority — this mirrors dsh Auto's rule that only `source.kind === 'user'` text
 * counts. The plugin records the user's messages as they enter the Session log and
 * checks a rule's text against them.
 *
 * @module dsh-vibe-guard/user-text
 */

import { USER_MSG_KEEP } from './consts.ts'
import { NEGATION_SOURCE } from './strings.ts'

/** A `user/message` event, read structurally so the plugin does not depend on the
 * full Message type. */
export interface UserMessageLike {
  source?: { kind?: string }
  content?: unknown
}

/** Flatten model-facing blocks to plain text. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((b) => (typeof b === 'object' && b !== null && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join(' ')
  return ''
}

/**
 * The user's own words arrive under two source kinds (BUG-69):
 *  - `user` — typed into the composer;
 *  - `user-question-reply` — the answer to an `ask_user_question` the agent asked.
 *    The harness relays that answer as a `user/message` whose content is a JSON
 *    blob `{kind:'answer_to_pending_question', questions:[...], answers:[...]}`.
 *    The old tracker kept only `kind === 'user'`, so an explicit chat approval
 *    ("pls you do the drop table") was invisible to the reviewer, which then
 *    refused the call as "the user never asked" — a block the user had already
 *    overruled. Question replies ARE the user deciding; they count as authority.
 */
const USER_SOURCES = new Set(['user', 'user-question-reply'])

/** Flatten a `user-question-reply` payload to the user's readable answer.
 *  The question text is agent-authored and is dropped; only the answer is stored. Unparseable payloads fall back to the raw
 *  text rather than dropping the user's answer. */
function questionReplyText(content: unknown): string {
  const raw = textOf(content)
  if (raw === '') return ''
  let parsed: { kind?: unknown; questions?: unknown; answers?: unknown }
  try { parsed = JSON.parse(raw) } catch { return raw }
  if (parsed?.kind !== 'answer_to_pending_question' || !Array.isArray(parsed.answers)) return raw
  const lines: string[] = []
  for (const a of parsed.answers as Array<Record<string, unknown>>) {
    const custom = typeof a?.custom === 'string' ? a.custom.trim() : ''
    const selected = Array.isArray(a?.selected)
      ? (a.selected as unknown[]).filter((s): s is string => typeof s === 'string').join(', ')
      : ''
    const answer = custom !== '' ? custom : selected
    if (answer === '') continue
    // R9: ONLY the user's words are stored. The question is agent-authored — embedding it
    // let agent text name a project / ask for web research and ride the user's "ok", and
    // fake extra "user" lines in the reviewer prompt. The label is fixed, the answer one line.
    lines.push(`The user answered a question the agent asked with: "${answer.replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ')}"`)
  }
  return lines.length > 0 ? lines.join('\n') : raw
}

/** "research on the web", "look it up online", "web research", "search the internet" ... */
const WEB_RESEARCH = /\b(research|look\s*up|search|google|find\s*out)\b[^.\n]{0,40}\b(web|online|internet)\b|\b(web|online|internet)\s+(research|search)\b/i

/** A refusal right before the research ask: "don't research the web, use the local copy"
 *  must NOT arm the fetch-only auto-pass (review B5). Mirrors the gate's NEGATION
 *  idea: a negation within the 40 characters before the match disqualifies it.
 *  The word list is the shared NEGATION_SOURCE (strings.ts); the WINDOW stays
 *  narrower here on purpose — the match is bounded by sentence ends (`[^.\n]`),
 *  so a wider before-window would catch negations from unrelated sentences. */
const NEGATION_BEFORE = new RegExp(`${NEGATION_SOURCE}[^.\\n]{0,40}$`, 'i')

function researchRequested(text: string): boolean {
  // matchAll needs a global flag; the shared pattern stays non-global.
  const re = new RegExp(WEB_RESEARCH.source, 'gi')
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0)
    if (!NEGATION_BEFORE.test(before)) return true
  }
  return false
}

export class UserTextTracker {
  private seen = new Map<string, string[]>()
  /** Sessions whose LATEST user message asked for web research. */
  private research = new Set<string>()
  /** Sessions already replayed from their stored log. */
  private hydrated = new Set<string>()
  /** Reads a session's stored events. A restored session's log never fires
   *  `session/event`, so after a restart the tracker would be empty and the
   *  reviewer would see "no user request" for a request the user did make. */
  loader: ((sessionId: string) => UserMessageLike[]) | null = null

  /** Replay a session's stored user messages once. Returns whether it ran now with data. */
  private ensure(sessionId: string): boolean {
    if (this.hydrated.has(sessionId)) return false
    this.hydrated.add(sessionId)
    let events: UserMessageLike[] = []
    try { events = this.loader?.(sessionId) ?? [] } catch { /* unreadable log: live-only */ }
    for (const e of events) this.add(sessionId, e)
    return events.length > 0
  }

  /** The user's last few typed messages: the reviewer's only authority. */
  recent(sessionId: string, n = 5): string[] {
    this.ensure(sessionId)
    return (this.seen.get(sessionId) ?? []).slice(-n)
  }

  /** True while the user's latest message asked for web research (a new message resets it). */
  webResearchActive(sessionId: string): boolean {
    this.ensure(sessionId)
    return this.research.has(sessionId)
  }

  /** Record one user message. Only user-sourced messages are stored: `user`
   *  (typed) and `user-question-reply` (the user's answer to an
   *  ask_user_question, BUG-69). Everything else — agent messages, subagent
   *  notices, time context, tool results — is injected content and is skipped,
   *  never stored as authority. Returns whether anything was stored, so the
   *  caller can act on new authority (the gate invalidates stale `ask`
   *  verdicts when it is true). */
  record(sessionId: string, message: UserMessageLike): boolean {
    // The live event is already in the session log, so a first-time replay
    // already holds it: don't store it twice.
    if (this.ensure(sessionId) && (this.seen.get(sessionId)?.length ?? 0) > 0) return true
    return this.add(sessionId, message)
  }

  private add(sessionId: string, message: UserMessageLike): boolean {
    const kind = message?.source?.kind
    if (kind === undefined || !USER_SOURCES.has(kind)) return false
    const text = kind === 'user-question-reply' ? questionReplyText(message.content) : textOf(message.content)
    if (text === '') return false
    // Authority comes only from the user's own words, and only the latest message counts.
    if (researchRequested(text)) this.research.add(sessionId)
    else this.research.delete(sessionId)
    const list = this.seen.get(sessionId) ?? []
    list.push(text)
    if (list.length > USER_MSG_KEEP) list.shift()
    this.seen.set(sessionId, list)
    return true
  }

  /** Does `needle` quote the user? Whole message, a whole sentence/line of it, or a word-bounded
   *  fragment of at least 12 characters — never a stray letter or word (R22). */
  private quotes(entry: string, needle: string): boolean {
    const norm = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase()
    const n = norm(needle), e = norm(entry)
    if (n === '') return false
    if (n === e || e.split(/[.!?;\n]+/).some((part) => norm(part) === n)) return true
    if (n.length < 12) return false
    const i = e.indexOf(n)
    return i >= 0 && !/\w/.test(e[i - 1] ?? ' ') && !/\w/.test(e[i + n.length] ?? ' ')
  }

  /** Whether this exact text came from the user, not from injected content. */
  isUserText(sessionId: string, text: string): boolean {
    this.ensure(sessionId)
    return (this.seen.get(sessionId) ?? []).some((entry) => this.quotes(entry, text))
  }

  /** The user's own wording for a rule, when the tracker has it. */
  wordingOf(sessionId: string, text: string): string {
    this.ensure(sessionId)
    const needle = text.trim()
    return (this.seen.get(sessionId) ?? []).find((entry) => this.quotes(entry, needle)) ?? needle
  }
}
