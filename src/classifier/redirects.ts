import { words } from './shell-words.ts'

/**
 * Standard sinks and descriptor dupes are not file writes. `grep x 2>/dev/null`
 * and `cmd > /dev/null 2>&1` must stay read-only: the sink is the kernel's null
 * device, not a path the agent writes to, and `>&1` duplicates a descriptor
 * rather than opening anything (BUG-28).
 */
const STANDARD_SINKS = new Set([
  '/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr', '/dev/tty',
  '/dev/fd/0', '/dev/fd/1', '/dev/fd/2',
])

export function isStandardSink(target: string): boolean {
  if (/^&\d+$/.test(target)) return true // `>&1`, `2>&1`
  const t = target.startsWith('file:') ? target.slice(5) : target
  return STANDARD_SINKS.has(t)
}

/** A shell redirect token (`2>/dev/null`, `>out.txt`, `>&1`, `&>out.txt`), not a command argument. */
export function isRedirectToken(word: string): boolean {
  return /^[0-9]*&?[<>]/.test(word) || /^&\d+$/.test(word)
}

/**
 * Redirect targets (`2>/dev/null`, `> path`, `>> path`, `&> path`) are write
 * targets, relative or absolute. Bash needs no whitespace before the operator —
 * `echo x>/etc/cron.d/y` writes /etc/cron.d/y — so the operator is matched
 * ANYWHERE in the part (BUG-58), with quoted spans masked first so a `>` inside
 * quotes is not read as one. The target itself may still be quoted.
 */
export function redirectTargets(part: string): string[] {
  // Mask only the CONTENTS of quoted spans, keeping the quote characters: a `>`
  // inside quotes must not read as a redirect, but `>"/etc/x"` IS a redirect to
  // /etc/x and the quote chars are what the target regex below needs to match.
  // (Blanking the whole span, quotes included, erased the operator's neighbour
  // and lost the target entirely — BUG-58 quoted case.)
  const masked = part.replace(/"([^"]*)"|'([^']*)'/g, (m, d, s) => {
    const inner = d ?? s ?? ''
    return (m[0] ?? '') + ' '.repeat(inner.length) + (m[m.length - 1] ?? '')
  })
  const out: string[] = []
  const re = /[0-9]*&?>{1,2}\s*/g
  let m: RegExpExecArray | null
  while ((m = re.exec(masked)) !== null) {
    const after = part.slice(m.index + m[0].length)
    const quoted = /^"([^"]*)"/.exec(after) ?? /^'([^']*)'/.exec(after)
    if (quoted !== null) {
      out.push(quoted[1])
      re.lastIndex = m.index + m[0].length + quoted[0].length
      continue
    }
    const bare = /^[^\s;]+/.exec(after)
    if (bare !== null) out.push(bare[0])
  }
  return out.filter((t) => t !== '' && !isStandardSink(t))
}
