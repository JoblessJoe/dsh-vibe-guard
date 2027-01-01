import { createHash } from 'node:crypto'
import { CALL_MAP_CAP } from '../consts.ts'

/** One `ungated` record per (session, tool) per this long (R15). */
const UNGATED_EVERY_MS = 10_000

/** What to emit for one ungated call. */
export interface UngatedRecord {
  tool: string
  argsHash: string
  argsSize: number
  summary: string
  suppressed?: number
}

/**
 * Rate limiter for ungated tool calls (web_fetch, mcp__*, send_message, …): the
 * guard does not decide these, but the user must still be able to see that they
 * ran (R15). One cheap record per (session, tool) per ~10 s — tool, args hash +
 * size, a short summary — and the calls skipped in between are counted in the
 * next record.
 */
export class UngatedObserver {
  /** `scope\0tool` → last record time + calls skipped since. */
  private readonly seen = new Map<string, { at: number; suppressed: number }>()

  /** The record to emit for this call, or null while it is inside the rate-limit window. */
  observe(scope: string, tool: string, args: unknown, now: number): UngatedRecord | null {
    const key = `${scope}\0${tool}`
    const prev = this.seen.get(key)
    if (prev !== undefined && now - prev.at < UNGATED_EVERY_MS) { prev.suppressed++; return null }
    if (this.seen.size >= CALL_MAP_CAP) {
      const oldest = this.seen.keys().next()
      if (!oldest.done) this.seen.delete(oldest.value)
    }
    this.seen.set(key, { at: now, suppressed: 0 })
    let json = ''
    try { json = JSON.stringify(args ?? null) ?? '' } catch { json = String(args) }
    const a = (args ?? {}) as Record<string, unknown>
    const pick = [a.url, a.query, a.command, a.path, a.name, a.text, a.prompt].find((v) => typeof v === 'string' && v !== '')
    return {
      tool, argsHash: createHash('sha256').update(json.length > 1_000_000 ? json.slice(0, 1_000_000) : json).digest('hex').slice(0, 12),
      argsSize: json.length, summary: typeof pick === 'string' ? pick.slice(0, 200) : '',
      ...(prev !== undefined && prev.suppressed > 0 ? { suppressed: prev.suppressed } : {}),
    }
  }
}
