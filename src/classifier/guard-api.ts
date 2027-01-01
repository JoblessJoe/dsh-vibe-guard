/** The plugin's own HTTP routes. */
const GUARD_API_SEGMENT = 'dsh-vibe-guard'

/**
 * R2: does the command name the guard's control API? A text regex is not an authority
 * boundary, so the command is first normalised the way a shell/URL parser would see it:
 * quotes and backslashes dropped, %xx decoded, `.`/`..`/empty segments collapsed, then each
 * `/api/<segment>` is tested as a literal, a glob (`*` `?` `[..]`) or a brace list.
 */
export function namesGuardApi(command: string): boolean {
  let t = command
  for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(t); if (d === t) break; t = d } catch { t = t.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); break } }
  t = t.replace(/["'`\\]/g, '').replace(/\/(?:\.?\/)+/g, '/')
  // `x/../api` → drop the segment before each `..`
  for (let prev = ''; prev !== t;) { prev = t; t = t.replace(/\/[^/\s]+\/\.\.(?=\/|$|\s)/g, '') }
  for (const m of t.matchAll(/\/api\/([^/\s#]*)/gi)) { // `?` stays: it is a glob char as often as a query separator
    for (const alt of braceAlternatives(m[1].toLowerCase())) {
      if (alt.split('?')[0].startsWith(GUARD_API_SEGMENT)) return true
      if (/[*?[]/.test(alt) && globMatches(alt, GUARD_API_SEGMENT)) return true
    }
  }
  return false
}

/** `a-{b,c}-d` → `a-b-d`, `a-c-d`, plus the braces-stripped form (`{b}` is just `b`). One level is enough here. */
function braceAlternatives(seg: string): string[] {
  const m = /^(.*?)\{([^{}]*)\}(.*)$/.exec(seg)
  if (m === null) return [seg]
  return m[2].split(',').flatMap((x) => braceAlternatives(m[1] + x + m[3]))
}

function globMatches(glob: string, text: string): boolean {
  const re = glob.replace(/[.+^$(){}|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  try { return new RegExp(`^${re}`, 'i').test(text) } catch { return true } // an unreadable glob is treated as a hit
}
