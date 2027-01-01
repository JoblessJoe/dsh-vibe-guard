/**
 * Structured fail-soft logging. Every "best effort" catch in the plugin reports
 * here instead of swallowing the error, so a broken sink, a torn rules file or a
 * missing host API shows up in the host log with a stable prefix and a component
 * name. A log call can never throw and never changes a decision.
 *
 * Each (component, message) pair is reported ONCE per process (the full count is
 * kept for the status tool), so a failing sink cannot flood the log.
 *
 * @module dsh-vibe-guard/log
 */

export type LogSink = (level: 'warn' | 'error', line: string) => void

let sink: LogSink = (level, line) => { (level === 'error' ? console.error : console.warn)(line) }
const seen = new Map<string, number>()

/** Replace the output (plugin/host-logging.ts wires the host logger; tests capture lines). */
export function setLogSink(next: LogSink | null): void {
  sink = next ?? ((level, line) => { (level === 'error' ? console.error : console.warn)(line) })
}

/** Forget what was already reported (tests). */
export function resetLog(): void { seen.clear() }

/** Short, single-line text for an unknown thrown value. */
export function errText(e: unknown): string {
  const m = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
  return m.replace(/\s+/g, ' ').trim().slice(0, 240)
}

function report(level: 'warn' | 'error', component: string, message: string, err?: unknown): void {
  try {
    const key = `${level}\0${component}\0${message}`
    const n = (seen.get(key) ?? 0) + 1
    if (seen.size >= 200 && !seen.has(key)) seen.delete(seen.keys().next().value as string)
    seen.set(key, n)
    if (n > 1) return // already reported once
    sink(level, `[vibe-guard] ${component}: ${message}${err !== undefined ? ` (${errText(err)})` : ''}`)
  } catch { /* logging must never throw */ }
}

/** A degraded-but-working condition. */
export function logWarn(component: string, message: string, err?: unknown): void { report('warn', component, message, err) }

/** Something that should not happen and loses data or a guarantee. */
export function logError(component: string, message: string, err?: unknown): void { report('error', component, message, err) }

/** How often a (level, component, message) was hit, for diagnostics. */
export function logCounts(): Array<{ key: string; count: number }> {
  return [...seen].map(([key, count]) => ({ key: key.replace(/\0/g, ' / '), count }))
}
