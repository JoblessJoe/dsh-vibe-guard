import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { redactValue } from '../redact.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** The guard view for one session. */
export function stateRoute(guard: VibeGuard): Route {
  return {
    path: '/api/dsh-vibe-guard/state',
    methods: ['GET'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const url = new URL(request.url)
      const session = url.searchParams.get('session') ?? 'current'
      if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
      return json(redactValue(guard.view(session)))
    },
  }
}
