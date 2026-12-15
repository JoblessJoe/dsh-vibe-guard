/**
 * `/api/dsh-vibe-guard` JSON routes — the only way the client half can read the
 * host's state. A client plugin cannot read a host service: the client runs in the
 * browser against the module table, and the host/client boundary is the /api channel
 * (same shape as dsh-projects).
 *
 * Routes are read-only except revoke, which is a user action: the agent can never
 * add a grant, and the deny tier is never upgradable.
 *
 * @module dsh-vibe-guard/routes
 */

import type { VibeGuard } from './guard.ts'
import type { Tier } from './tier.ts'

const json = (body: unknown, status = 200): Response =>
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
 */
const crossSite = (request: Request): boolean =>
  request.headers.get('sec-fetch-site') === 'cross-site'

const foreignOrigin = (request: Request): boolean => {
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
const sessionKeyOk = (s: string): boolean => s.length <= 200 && !/[\u0000-\u001f\u007f]/.test(s)

export interface Route {
  path: string
  methods: string[]
  handle: (request: Request) => Promise<Response>
}

/**
 * @param guard - the policy core.
 * @param applyTier - moves the TWO REAL KNOBS for a session
 *   (`setSandboxMode` + `setApprovalPolicy`). Without it the route would only
 *   change plugin state, which is exactly the bug this fixes: a tier pick in the
 *   picker must change what the session actually does, not just what the tab shows.
 */
export function buildRoutes(
  guard: VibeGuard,
  applyTier: (sessionId: string, tier: Tier) => void = () => {},
): Route[] {
  return [
    {
      path: '/api/dsh-vibe-guard/state',
      methods: ['GET'],
      handle: async (request) => {
        if (foreignOrigin(request)) return json({ ok: false, code: 'foreignOrigin' }, 403)
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        return json(guard.view(session))
      },
    },
    {
      path: '/api/dsh-vibe-guard/decisions',
      methods: ['GET'],
      handle: async (request) => {
        if (foreignOrigin(request)) return json({ ok: false, code: 'foreignOrigin' }, 403)
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        return json(guard.audit.view(session))
      },
    },
    {
      path: '/api/dsh-vibe-guard/revoke',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { fingerprint?: string; session?: string }
        const fingerprint = String(body.fingerprint ?? '')
        if (fingerprint === '') return json({ ok: false, code: 'missingFingerprint' }, 400)
        // Revoke is user-sourced only. There is no route that adds a grant.
        const revoked = guard.revoke(fingerprint)
        return json({ ok: revoked, fingerprint })
      },
    },
    {
      path: '/api/dsh-vibe-guard/tier',
      methods: ['POST'],
      handle: async (request) => {
        if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
        const body = await request.json().catch(() => ({})) as { session?: string; tier?: string }
        const tier = String(body.tier ?? '')
        if (tier !== 'auto' && tier !== 'ask') return json({ ok: false, code: 'invalidTier' }, 400)
        const session = String(body.session ?? 'current')
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        // The deny tier is never lifted by a tier change: applyTier keeps secrets = deny.
        // And the tier must move the session's real knobs, not just the class table.
        // applyTier (the injected knob mover) already applies the class table once —
        // applying it again here would be a no-op double write.
        // B12: the "from" is THIS session's previous tier — 'current' has no
        // session entry of its own, so it reads the default.
        const from = guard.currentTier(session === 'current' ? undefined : session)
        applyTier(session, tier)
        const view = guard.view(session)
        guard.telemetry?.event('tier-change', session, { from, to: tier })
        return json({ ok: true, mode: view.mode, classes: view.classes })
      },
    },
  ]
}
