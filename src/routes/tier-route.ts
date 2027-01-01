import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import type { Tier } from '../tier.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Switch the tier of a session. */
export function tierRoute(guard: VibeGuard, applyTier: (sessionId: string, tier: Tier) => void): Route {
  return {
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
      const tierLine = `${CHAT_TAG_R} the user switched Vibe Guard to the "${tier}" tier${tier === 'ask' ? ' (guard off: flagged calls become real prompts; only secrets, rule writes and deny rules keep their guard)' : ' (a reviewer decides flagged calls; no prompts)'}.`
      guard.emit('tier-change', session, { from, to: tier, via: 'ui' }, tierLine)
      if (session === 'current') guard.notifyAll(tierLine)
      return json({ ok: true, mode: view.mode, classes: view.classes })
    },
  }
}
