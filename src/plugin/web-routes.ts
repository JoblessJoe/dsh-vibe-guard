import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import type { Tier } from '../tier.ts'
import { buildRoutes } from '../routes/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { logError } from '../log.ts'
import type { ReviewRoutePin } from './review-model-call.ts'

/**
 * Web routes — the /api channel is the only way the client half can read the
 * host's state. A tui profile still gets the agent tools. The tier route must
 * move the two real knobs through the service, not just the class table.
 * `connection` is web-only: an optional dependency, so a headless/tui profile still activates.
 */
export function installWebRoutes(
  ctx: Context,
  core: VibeGuard,
  applyTier: (sessionId: string, tier: Tier) => void,
  sessionRoutes: Map<string, ReviewRoutePin>,
): void {
  ctx.inject(['connection'], (c: any) => {
    const connection = c.get('connection') as any
    if (!connection?.fetch?.register) return
    for (const route of buildRoutes(core, applyTier, reviewRoutePins(sessionRoutes))) {
      c.effect(
        () => connection.fetch.register({
          path: route.path,
          methods: route.methods,
          requestBody: 'buffered',
          fetch: async (request: Request): Promise<Response> => {
            try {
              return await route.handle(request)
            } catch (error) {
              logError('route', `${route.path} failed`, error)
              return new Response(JSON.stringify({ ok: false, code: 'internalError', error: String(error) }),
                { status: 500, headers: { 'content-type': 'application/json' } })
            }
          },
        }),
        `dsh-vibe-guard.route${route.path}`,
      )
    }
  })
}

/** Read and write access to the per-session reviewer route pins. */
function reviewRoutePins(sessionRoutes: Map<string, ReviewRoutePin>) {
  return {
    get: (sessionId: string) => sessionRoutes.get(sessionId) ?? null,
    set: (sessionId: string, pin: ReviewRoutePin | null) => {
      if (pin === null) sessionRoutes.delete(sessionId)
      else {
        // Bound the map (code review 2026-12-26, GROUP C): pins are keyed by
        // session id and never swept, so a long-lived host with many sessions
        // would grow it forever. Drop the oldest pin once at the cap — a pin
        // is a per-session convenience; losing the oldest is harmless next to
        // an unbounded map.
        if (!sessionRoutes.has(sessionId) && sessionRoutes.size >= CALL_MAP_CAP) {
          const oldest = sessionRoutes.keys().next().value
          if (oldest !== undefined) sessionRoutes.delete(oldest)
        }
        sessionRoutes.set(sessionId, pin)
      }
    },
  }
}
