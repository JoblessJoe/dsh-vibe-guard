/**
 * Make agent-controlled text inert inside the review prompt. The flagged command and
 * the flag reason sit between `<<<` markers; without this a command containing
 * `<<<END BLOCKED ACTION>>>` plus a fake `USER MESSAGES` block would land OUTSIDE the
 * untrusted region and read as the user's authority. Marker characters are replaced
 * and every line is prefixed, so no line of untrusted text can begin like one of the
 * prompt's own section headers.
 */
export function neutralizeUntrusted(text: string): string {
  return String(text)
    .replace(/<{3,}/g, '‹‹‹').replace(/>{3,}/g, '›››')
    // every line terminator a reader/LLM may honour: \r, \v, \f, NEL, U+2028/2029 — not only \n (A1)
    .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).map((l) => `| ${l}`).join('\n')
}

/** One line, no terminator a reader could honour as a new rule line. */
export const oneLine = (t: string): string => String(t).replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ')

/** Marker-only neutralization for file text (project rules): keeps markdown readable. */
export function neutralizeMarkers(text: string): string {
  return String(text).replace(/<{3,}/g, '‹‹‹').replace(/>{3,}/g, '›››')
}
