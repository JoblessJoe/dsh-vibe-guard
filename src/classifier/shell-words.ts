/** Shell grammar words that precede or close a command: `do rm x` is the command `rm x`. */
export const LEAD = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'time'])
export const CLOSERS = new Set(['done', 'fi', 'esac', '}', ')', ';;', 'for', 'case', 'in'])
export function commandWords(part: string): string[] {
  const w = words(part)
  while (w.length && (LEAD.has(w[0]) || /^[A-Za-z_]\w*=[^$`]*$/.test(w[0]))) w.shift()
  return w.length && CLOSERS.has(w[0]) && w[0] !== 'for' && w[0] !== 'case' ? [] : w
}

/** Shell-ish word split that respects single and double quotes. Exported: the
 *  fetch-only check in policy/fetch-commands.ts needs the same quote-aware argv view. */
export function words(part: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(part)) !== null) out.push(m[1] ?? m[2] ?? m[3])
  return out
}
