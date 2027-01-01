import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import type { RulesheetFile } from '../rulesheet-store.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** The user's editable reviewer rulesheet. */
export function rulesheetRoute(guard: VibeGuard): Route {
  return {
    // The user's EDITABLE rulesheet (free-text allow/deny/environment lines).
    // GET reads the stored user sections; POST replaces them. This is a USER
    // action: the browser route is same-origin fenced, and the agent reaches the
    // same store only through a confirmed vibe_guard_rulesheet call. The
    // built-in floor is NOT stored here — it is re-added at review time (BUG-60).
    path: '/api/dsh-vibe-guard/rulesheet',
    methods: ['GET', 'POST'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      if (request.method === 'GET') return json({ ok: true, rulesheet: guard.rulesheets.view() })
      const body = await request.json().catch(() => ({})) as Record<string, unknown>
      const res = guard.rulesheets.save(body as Partial<RulesheetFile>)
      if (!res.ok) return json({ ok: false, code: res.code }, 400)
      guard.emit('rulesheet-edit', null, {
        allow: res.user.allow, deny: res.user.deny, environment: res.user.environment, via: 'ui',
      })
      guard.notifyAll(`${CHAT_TAG_R} the user edited the reviewer rulesheet (${res.user.allow.length} allow, ${res.user.deny.length} deny, ${res.user.environment.length} environment rules) — it applies from the next review.`)
      return json({ ok: true, rulesheet: res.user })
    },
  }
}
