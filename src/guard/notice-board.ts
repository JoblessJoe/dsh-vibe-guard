import { CALL_MAP_CAP } from '../consts.ts'

/** A session-less event kept so sessions that start listening later can catch up (R24). */
export interface GlobalEvent {
  id: number
  at: number
  kind: string
  detail: Record<string, unknown>
}

/**
 * The lines the agent AND the user must see on a session's next tool result:
 * per-session notices, notices every session sees once, and the recent
 * session-less events each session's log may have missed.
 * Capped per session and overall; drained by the post-execute rewriter.
 */
export class NoticeBoard {
  /** sessionId → one-line notices waiting for that session's next tool result. */
  readonly notices = new Map<string, string[]>()
  /** Notices every session must see once (rulesheet edit, default-tier change, …). */
  private globalNotices: Array<{ id: number; text: string }> = []
  private globalSeq = 0
  private seenGlobal = new Map<string, number>()
  /** Last undelivered set recorded per session, so an unchanged queue is logged once. */
  private flushedKey = new Map<string, string>()
  /** Recent session-less events + which of them each session's log already holds (R24). */
  private globalEvents: GlobalEvent[] = []
  private globalEventSeq = 0
  private eventSeen = new Map<string, number>()

  /** Queue one visible line for a session's next tool result. */
  notify(scope: string, text: string): void {
    const list = this.notices.get(scope) ?? []
    if (list.length >= 20) list.shift()
    list.push(text)
    if (!this.notices.has(scope) && this.notices.size >= CALL_MAP_CAP) {
      const oldest = this.notices.keys().next()
      if (!oldest.done) this.notices.delete(oldest.value)
    }
    this.notices.set(scope, list)
  }

  /** Queue one line for EVERY session, shown on each session's next tool result. */
  notifyAll(text: string): void {
    this.globalNotices.push({ id: ++this.globalSeq, text })
    if (this.globalNotices.length > 50) this.globalNotices.shift()
  }

  /** Global notices a session has not seen yet. */
  private freshGlobalFor(scope: string): Array<{ id: number; text: string }> {
    const seen = this.seenGlobal.get(scope)
    return seen === undefined ? [] : this.globalNotices.filter((n) => n.id > seen)
  }

  /** Notices queued for a session (own + global it has not seen) that no tool result has carried yet. */
  pendingNoticeCount(scope: string): number {
    return (this.notices.get(scope)?.length ?? 0) + this.freshGlobalFor(scope).length
  }

  /** The texts still waiting for a session, or null when unchanged since the last call (so the log holds each set once). */
  undeliveredTextsIfNew(scope: string): string[] | null {
    const texts = [...(this.notices.get(scope) ?? []), ...this.freshGlobalFor(scope).map((n) => n.text)]
    if (texts.length === 0) return null
    const key = texts.join('\n')
    if (this.flushedKey.get(scope) === key) return null
    if (this.flushedKey.size >= CALL_MAP_CAP) {
      const oldest = this.flushedKey.keys().next()
      if (!oldest.done) this.flushedKey.delete(oldest.value)
    }
    this.flushedKey.set(scope, key)
    return texts
  }

  /** A session starts listening for global notices from now on (called on its first user message). */
  touchSession(scope: string): void {
    if (this.seenGlobal.has(scope)) return
    if (this.seenGlobal.size >= CALL_MAP_CAP) {
      const oldest = this.seenGlobal.keys().next()
      if (!oldest.done) { this.seenGlobal.delete(oldest.value); this.eventSeen.delete(oldest.value) }
    }
    this.seenGlobal.set(scope, this.globalSeq)
    this.eventSeen.set(scope, this.globalEventSeq)
  }

  /** Drain this session's queue plus the global notices it has not seen (consumed once). */
  takeNotices(scope: string | undefined): string[] {
    if (scope === undefined) return []
    const own = this.notices.get(scope) ?? []
    this.notices.delete(scope)
    const seen = this.seenGlobal.get(scope) ?? this.globalSeq
    const fresh = this.globalNotices.filter((n) => n.id > seen).map((n) => n.text)
    if (this.seenGlobal.has(scope) || fresh.length > 0) this.seenGlobal.set(scope, this.globalSeq)
    return [...own, ...fresh]
  }

  /**
   * Keep a session-less event (UI rulesheet edit, startup, a tier pick before a
   * session exists) and name the sessions that should write it into their log:
   * the 20 most recent listeners for global notices.
   */
  queueGlobalEvent(kind: string, detail: Record<string, unknown>): { id: number; targets: string[] } {
    const id = ++this.globalEventSeq
    this.globalEvents.push({ id, at: Date.now(), kind, detail })
    if (this.globalEvents.length > 50) this.globalEvents.shift()
    return { id, targets: [...this.seenGlobal.keys()].slice(-20) }
  }

  /** The session's log now holds every global event up to `id`. */
  markEventSeen(scope: string, id: number): void {
    this.eventSeen.set(scope, id)
  }

  /**
   * The session-less events this session's log missed (it was not among the 20
   * most recent listeners when they fired), marked as delivered. A session only
   * gets events from after it started listening.
   */
  takeMissedGlobalEvents(scope: string): GlobalEvent[] {
    const seen = this.eventSeen.get(scope)
    if (seen === undefined) return []
    const missed = this.globalEvents.filter((e) => e.id > seen)
    this.eventSeen.set(scope, missed.length > 0 ? missed[missed.length - 1].id : seen)
    return missed
  }
}
