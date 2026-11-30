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

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

export interface Route {
  path: string
  methods: string[]
  handle: (request: Request) => Promise<Response>
}

export function buildRoutes(guard: VibeGuard): Route[] {
  return [
    {
      path: '/api/dsh-vibe-guard/state',
      methods: ['GET'],
      handle: async (request) => {
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        return json(guard.view(session))
      },
    },
    {
      path: '/api/dsh-vibe-guard/decisions',
      methods: ['GET'],
      handle: async (request) => {
        const url = new URL(request.url)
        const session = url.searchParams.get('session') ?? 'current'
        return json(guard.audit.view(session))
      },
    },
    {
      path: '/api/dsh-vibe-guard/revoke',
      methods: ['POST'],
      handle: async (request) => {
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
        const body = await request.json().catch(() => ({})) as { session?: string; tier?: string }
        const tier = String(body.tier ?? '')
        if (tier !== 'auto' && tier !== 'ask' && tier !== 'deny') return json({ ok: false, code: 'invalidTier' }, 400)
        // The deny tier is never lifted by a tier change: tableForTier keeps secrets = deny.
        const view = guard.applyTier(tier)
        return json({ ok: true, mode: view.mode, classes: view.classes })
      },
    },
  ]
}
