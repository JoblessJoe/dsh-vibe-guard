import type { Context } from '@deepseek-ai/cordis'
import type { AutoReviewConfig } from './auto-review-config.ts'
import { warnHost } from './host-logging.ts'

/**
 * Route validation (fail-soft): the configured pin must name a real model, or
 * every review fails closed on a typo nobody sees. The host's model registry
 * is consulted ONCE at startup; a mismatch logs a warning with the known
 * models of that provider. A discovery failure is silent — catalog membership
 * does not constrain routing, so absence proves nothing.
 */
export function warnIfReviewModelUnknown(ctx: Context, cfg: AutoReviewConfig): void {
  const reviewProvider = cfg.provider
  const reviewModel = cfg.model
  try {
    const llm = (ctx as any).llm
    if (llm !== undefined && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
      void (async () => {
        const known = llm.listProviders().some((p: { id: string }) => p.id === reviewProvider)
        if (!known || reviewModel === undefined || reviewModel === '') return
        const models: Array<{ id: string }> = await llm.listModels(reviewProvider)
        if (!models.some((m) => m.id === reviewModel)) {
          const names = models.map((m) => m.id).slice(0, 12).join(', ')
          warnHost(ctx, `vibe-guard: autoReview.model "${reviewModel}" is not offered by provider "${reviewProvider}" (known: ${names || 'none'}). Reviews will fail closed until it is fixed.`)
        }
      })().catch(() => { /* no catalog or discovery failure: nothing to check against */ })
    }
  } catch { /* no llm service (tui/headless) */ }
}
