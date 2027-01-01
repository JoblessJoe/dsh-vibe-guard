import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { redactText, redactValue } from '../redact.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Approved-at-least-N-times fingerprints from telemetry (read-only). */
export function suggestionsRoute(guard: VibeGuard): Route {
  return {
    // C4: approved-≥N-times fingerprints from telemetry (read-only) …
    path: '/api/dsh-vibe-guard/suggestions',
    methods: ['GET'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const min = Number(new URL(request.url).searchParams.get('min') ?? 3)
      return json({ ok: true, suggestions: redactValue(guard.telemetry?.suggestions(Number.isFinite(min) ? min : 3) ?? []) })
    },
  }
}

/** Accept a suggestion: the user adds an allow line to the reviewer rulesheet. */
export function acceptSuggestionRoute(guard: VibeGuard): Route {
  return {
    // … and accept = the user adds an allow line to the reviewer rulesheet, through the same
    // store + emit as the rulesheet editor. Only a fingerprint that IS currently suggested.
    path: '/api/dsh-vibe-guard/suggestions/accept',
    methods: ['POST'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const body = await request.json().catch(() => ({})) as { fingerprint?: unknown }
      const hit = guard.telemetry?.suggestions(3).find((s) => s.fingerprint === body.fingerprint)
      if (hit === undefined) return json({ ok: false, code: 'notSuggested' }, 404)
      const cur = guard.rulesheets.view()
      // R12: the text is re-derived HERE from telemetry (the body only names a fingerprint),
      // collapsed to one line so it cannot add rulesheet-looking lines.
      const line = `The user routinely approves this exact command (approved ${hit.n}×): ${redactText(hit.command).replace(/[\s\u0085]+/g, ' ').trim().slice(0, 300)}`
      if (cur.allow.includes(line)) return json({ ok: true, rulesheet: cur })
      const res = guard.rulesheets.save({ ...cur, allow: [...cur.allow, line] })
      if (!res.ok) return json({ ok: false, code: res.code }, 400)
      guard.emit('rulesheet-edit', null, { allow: res.user.allow, deny: res.user.deny, environment: res.user.environment, via: 'suggestion' })
      guard.notifyAll(`${CHAT_TAG_R} the user added a reviewer allow rule from repeated approvals — it applies from the next review.`)
      return json({ ok: true, rulesheet: res.user })
    },
  }
}
