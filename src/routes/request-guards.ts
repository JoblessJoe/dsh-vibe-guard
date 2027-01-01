/** Same marker as gate/chat-notes.ts CHAT_TAG (kept literal: the gate imports the guard, not the routes). */
export const CHAT_TAG_R = '[vibe-guard]'

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/**
 * Defense in depth for every route. The host gateway already fences every
 * /api request (`packages/client/connection/src/api-request-trust.ts`: Host fence,
 * `sec-fetch-site: cross-site` refusal, Origin fence), so a cross-site POST from a
 * browser cannot reach these. The checks here cost nothing and keep the routes safe
 * even if they were ever served behind a different front door. A non-browser local
 * client (curl, the CLI) sends no Sec-Fetch-Site and no Origin and is unaffected.
 *
 * Origin (review B11): when an Origin header IS present it must be same-origin —
 * a DNS-rebinding page or another local origin cannot read the decision history
 * (commands, fingerprints, session ids) even if the gateway fence regresses.
 *
 * The GET routes (state, decisions) check BOTH fences too: they are read-only,
 * but they leak commands, fingerprints and session ids, and a cross-site embed
 * that could read them would be a (limited) information disclosure. The fence is
 * uniform now; there is no read/write split to remember.
 */
export const crossSite = (request: Request): boolean =>
  request.headers.get('sec-fetch-site') === 'cross-site'

export const foreignOrigin = (request: Request): boolean => {
  const origin = request.headers.get('origin')
  if (origin === null || origin === '') return false
  try {
    return new URL(origin).host !== new URL(request.url).host
  } catch {
    return true // unparseable Origin: refuse
  }
}

/** Session ids are scope keys: reject control characters and absurd lengths so a
 *  caller cannot spray unbounded scope-keyed state (review B11). */
export const sessionKeyOk = (s: string): boolean => s.length <= 200 && !/[\u0000-\u001f\u007f]/.test(s)
