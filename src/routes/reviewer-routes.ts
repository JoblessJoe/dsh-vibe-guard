import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Reviewer backstop status (read-only). */
export function reviewerStatusRoute(guard: VibeGuard): Route {
  return {
    // C2: reviewer backstop status (read-only) …
    path: '/api/dsh-vibe-guard/reviewer',
    methods: ['GET'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const session = new URL(request.url).searchParams.get('session') ?? 'current'
      if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
      return json({ ok: true, reviewer: guard.reflect?.status(session) ?? null })
    },
  }
}

/** User-sourced reset of the reviewer backstop. */
export function reviewerResetRoute(guard: VibeGuard): Route {
  return {
    // … and its user-sourced reset: the only state change here, and it is emitted
    // (telemetry + trajectory + a notice to the agent) like every other one.
    path: '/api/dsh-vibe-guard/reviewer/reset',
    methods: ['POST'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      if (guard.reflect === null) return json({ ok: false, code: 'noReviewer' }, 400)
      const body = await request.json().catch(() => ({})) as { session?: unknown }
      const session = String(body.session ?? 'current')
      if (!sessionKeyOk(session) || session === 'current') return json({ ok: false, code: 'invalidSession' }, 400)
      const before = guard.reflect.status(session)
      guard.reflect.reset(session)
      guard.backstopNoted.delete(session)
      guard.emit('reviewer-reset', session, { before, via: 'ui' },
        `${CHAT_TAG_R} the user reset the reviewer backstop (was ${before.failures} failures in a row, ${before.used}/${before.cap} reviews) — auto-review is available again.`)
      return json({ ok: true, reviewer: guard.reflect.status(session) })
    },
  }
}
