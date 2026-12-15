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

/** How many recent user messages are kept per session. */
const KEEP = 50

/** "research on the web", "look it up online", "web research", "search the internet" ... */
const WEB_RESEARCH = /\b(research|look\s*up|search|google|find\s*out)\b[^.\n]{0,40}\b(web|online|internet)\b|\b(web|online|internet)\s+(research|search)\b/i

/** A refusal right before the research ask: "don't research the web, use the local copy"
 *  must NOT arm the fetch-only auto-pass (review B5). Mirrors the gate's NEGATION
 *  idea: a negation within the 40 characters before the match disqualifies it. */
const NEGATION_BEFORE = /\b(don'?t|do\s+not|doesn'?t|never|no|not|stop|avoid|refrain|without)\b[^.\n]{0,40}$/i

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

  /** The user's last few typed messages: the reviewer's only authority. */
  recent(sessionId: string, n = 5): string[] {
    return (this.seen.get(sessionId) ?? []).slice(-n)
  }

  /** True while the user's latest message asked for web research (a new message resets it). */
  webResearchActive(sessionId: string): boolean {
    return this.research.has(sessionId)
  }

  /** Record one user message. Only `source.kind === 'user'` is stored. */
  record(sessionId: string, message: UserMessageLike): void {
    if (message?.source?.kind !== 'user') return
    const text = textOf(message.content)
    if (text === '') return
    // Authority comes only from the user's own words, and only the latest message counts.
    if (researchRequested(text)) this.research.add(sessionId)
    else this.research.delete(sessionId)
    const list = this.seen.get(sessionId) ?? []
    list.push(text)
    if (list.length > KEEP) list.shift()
    this.seen.set(sessionId, list)
  }

  /** Whether this exact text came from the user, not from injected content. */
  isUserText(sessionId: string, text: string): boolean {
    const list = this.seen.get(sessionId)
    if (list === undefined) return false
    const needle = text.trim()
    if (needle === '') return false
    return list.some((entry) => entry.includes(needle))
  }

  /** The user's own wording for a rule, when the tracker has it. */
  wordingOf(sessionId: string, text: string): string {
    const needle = text.trim()
    const hit = (this.seen.get(sessionId) ?? []).find((entry) => entry.includes(needle))
    return hit ?? needle
  }
}
