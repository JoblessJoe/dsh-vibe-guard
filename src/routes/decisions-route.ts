import type { VibeGuard } from '../guard/index.ts'
import type { Route } from './route-types.ts'
import { redactValue } from '../redact.ts'
import { CHAT_TAG_R, crossSite, foreignOrigin, json, sessionKeyOk } from './request-guards.ts'

/** Recent decisions; `persisted=1` reads the telemetry DB with filters. */
export function decisionsRoute(guard: VibeGuard): Route {
  return {
    path: '/api/dsh-vibe-guard/decisions',
    methods: ['GET'],
    handle: async (request) => {
      if (crossSite(request) || foreignOrigin(request)) return json({ ok: false, code: 'crossSite' }, 403)
      const url = new URL(request.url)
      const session = url.searchParams.get('session') ?? 'current'
      if (!sessionKeyOk(session)) return json({ ok: false, code: 'invalidSession' }, 400)
      // C1/C5: `persisted=1` reads the telemetry DB (survives restarts) with filters;
      // `format=jsonl` downloads it. Rows are redacted at write time and again here.
      if (url.searchParams.get('persisted') !== '1') return json(redactValue(guard.audit.view(session)))
      const q = url.searchParams
      const num = (k: string): number | undefined => { const n = Number(q.get(k)); return q.get(k) !== null && Number.isFinite(n) ? n : undefined }
      const sess = q.get('session')
      const rows = redactValue(guard.telemetry?.query({
        session: sess !== null && sess !== 'current' ? sess : undefined,
        outcome: q.get('outcome') ?? undefined, cls: q.get('cls') ?? undefined,
        since: num('since'), until: num('until'), limit: num('limit'), withReview: q.get('review') === '1',
      }) ?? [])
      if (q.get('format') === 'jsonl') {
        return new Response(rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), {
          headers: { 'content-type': 'application/x-ndjson', 'content-disposition': 'attachment; filename="vibe-guard-decisions.jsonl"' },
        })
      }
      return json({ ok: true, telemetry: guard.telemetry !== null, decisions: rows })
    },
  }
}
