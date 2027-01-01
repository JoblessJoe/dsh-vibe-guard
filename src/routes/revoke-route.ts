import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Revoke a grant or rule (user-sourced only; no route adds a grant). */
export function revokeRoute(guard: VibeGuard): Route {
  return {
    path: '/api/dsh-vibe-guard/revoke',
    methods: ['POST'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const body = await request.json().catch(() => ({})) as { fingerprint?: string; session?: string }
      const fingerprint = String(body.fingerprint ?? '')
      if (fingerprint === '') return json({ ok: false, code: 'missingFingerprint' }, 400)
      // Revoke is user-sourced only. There is no route that adds a grant.
      const revoked = guard.revoke(fingerprint)
      const rs = typeof body.session === 'string' && sessionKeyOk(body.session) ? body.session : null
      guard.emit('revoke', rs, { fingerprint, ok: revoked, via: 'ui' },
        revoked ? `${CHAT_TAG_R} the user revoked a grant/rule (${fingerprint.slice(0, 60)}) — it no longer applies.` : undefined)
      if (revoked && rs === null) guard.notifyAll(`${CHAT_TAG_R} the user revoked a grant/rule (${fingerprint.slice(0, 60)}) — it no longer applies.`)
      return json({ ok: revoked, fingerprint })
    },
  }
}
