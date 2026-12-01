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

export class UserTextTracker {
  private seen = new Map<string, string[]>()

  /** Record one user message. Only `source.kind === 'user'` is stored. */
  record(sessionId: string, message: UserMessageLike): void {
    if (message?.source?.kind !== 'user') return
    const text = textOf(message.content)
    if (text === '') return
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
