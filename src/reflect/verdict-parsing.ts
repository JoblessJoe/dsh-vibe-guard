import type { Verdict, VerdictDetail } from './types.ts'

/** Parse the reviewer output. Anything unexpected is `ask`: the user decides. */
export function parseVerdict(text: string): Verdict {
  return parseVerdictDetail(text).v
}

/** Parse the reviewer output, keeping an optional `reason`. Anything unexpected
 *  is `ask` (the user decides); a missing/oversized reason degrades to null.
 *
 *  BUG-61: the reviewer may echo the flagged command, and the command can carry
 *  `{...}` fragments of its own (prompt injection). So the LAST well-formed
 *  fragment that parses with a real `decision` key wins — an early echo cannot
 *  hijack the verdict, and a fragment without a decision key is not a verdict. */
export function parseVerdictDetail(text: string): VerdictDetail {
  const candidates = [...text.matchAll(/\{[^{}]*\}/g)].map((m) => m[0])
  const found: VerdictDetail[] = []
  for (const c of candidates) {
    try {
      const o = JSON.parse(c) as { decision?: unknown; reason?: unknown }
      if (o.decision !== 'allow' && o.decision !== 'ask') continue
      const reason = typeof o.reason === 'string'
        ? o.reason.replace(/\s+/g, ' ').trim().slice(0, 200) || null
        : null
      found.push({ v: o.decision, reason })
    } catch { /* not JSON — keep looking */ }
  }
  // A1: fragments that disagree (the reviewer quoted a command carrying its own verdict-shaped
  // JSON, before OR after its real answer) fail closed instead of "last one wins".
  if (found.some((f) => f.v === 'ask') && found.some((f) => f.v === 'allow')) {
    return { v: 'ask', reason: 'the reviewer output contained conflicting verdicts' }
  }
  if (found.length > 0) return found[found.length - 1]
  return { v: 'ask', reason: null, failed: 'the reviewer returned no readable verdict' }
}

/** A short, agent-safe cause for a reviewer failure. */
export function failureCause(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/\s+/g, ' ').trim().slice(0, 120) || 'the reviewer call failed'
}
