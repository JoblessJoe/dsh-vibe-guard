import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import type { RouteControl, RoutePin } from './route-types.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** The per-session reviewer model pin. */
export function reviewRoutePinRoute(guard: VibeGuard, routeControl: RouteControl | undefined): Route {
  return {
    // The per-session reviewer route pin: which model ONE session's reviews
    // run on. Empty body (POST) clears the pin → that session reviews on the
    // deployment default again. Read-only state + a user pin: no grant is
    // involved, and the deployment default still wins for every other session.
    path: '/api/dsh-vibe-guard/review-route',
    methods: ['GET', 'POST'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const url = new URL(request.url)
      if (routeControl === undefined) return json({ pinned: null })
      if (request.method === 'GET') {
        const session = url.searchParams.get('session') ?? 'current'
        if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
        return json({ pinned: routeControl.get(session) })
      }
      const body = await request.json().catch(() => ({})) as { session?: unknown; provider?: unknown; model?: unknown; reasoningEffort?: unknown }
      const session = String(body.session ?? 'current')
      if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
      const str = (v: unknown): string | undefined => typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
      const pin: RoutePin = {
        ...str(body.provider) !== undefined ? { provider: str(body.provider) } : {},
        ...str(body.model) !== undefined ? { model: str(body.model) } : {},
        ...str(body.reasoningEffort) !== undefined ? { reasoningEffort: str(body.reasoningEffort) } : {},
      }
      const empty = pin.provider === undefined && pin.model === undefined && pin.reasoningEffort === undefined
      routeControl.set(session, empty ? null : pin)
      const routeLine = empty
        ? `${CHAT_TAG_R} the reviewer model pin was cleared — reviews use the default route.`
        : `${CHAT_TAG_R} the user pinned the reviewer to ${pin.provider ?? '(session provider)'}/${pin.model ?? '(session model)'}.`
      guard.emit('review-route-change', session, { pin: empty ? null : pin, via: 'ui' }, routeLine)
      return json({ ok: true, pinned: empty ? null : pin })
    },
  }
}
