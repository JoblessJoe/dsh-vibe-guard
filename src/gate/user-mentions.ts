import { NEGATION_SOURCE } from '../strings.ts'

export const NEGATION = new RegExp(NEGATION_SOURCE, 'i')

/**
 * Whether one of the user's messages names `needle` WITHOUT negating it.
 * A negation ("do NOT install X", "never remove X") disqualifies the mention —
 * a substring match on "install" alone read "do not install dsh-foo" as
 * authorization for that exact install. Two refinements (review B6): the needle
 * must match at a WORD boundary (`install_bundle` inside "reinstall_bundle_dsh-foo"
 * is not a mention of `install_bundle`), and a negation AFTER the mention counts
 * too ("install X — actually don't" is a refusal, not authorization).
 */
export function userNamed(messages: string[], needle: string): boolean {
  const re = new RegExp(`(^|[^\\w])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`, 'gi')
  return messages.some((m) => {
    for (const match of m.matchAll(re)) {
      const idx = (match.index ?? 0) + match[1].length
      const before = m.slice(Math.max(0, idx - 80), idx)
      const after = m.slice(idx + needle.length, idx + needle.length + 40)
      if (!NEGATION.test(before) && !NEGATION.test(after)) return true
    }
    return false
  })
}
