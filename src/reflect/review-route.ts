/**
 * The route a review call runs on. `provider`/`model` are the resolved pair;
 * `reasoningEffort` is adapter-owned and carried only when configured.
 */
export interface ReviewRoute {
  provider: string
  model: string
  reasoningEffort?: string
}

/**
 * Resolve the reviewer's model route. PRECEDENCE: the configured
 * `autoReview.provider`/`model` pin the review to a dedicated route (a spare
 * small model on a box with VRAM to spare) — each field independently; an
 * unset or blank configured field falls back to the session's own route, read
 * from the execution's request header. Unresolved (neither configured nor on
 * the session header) throws: the reviewer has no route, and the failure is
 * counted against the backstop like any other.
 *
 * Pure so the precedence is testable without the harness runtime.
 */
export function resolveReviewRoute(
  configured: { provider?: string; model?: string; reasoningEffort?: string },
  header?: { config?: { provider?: string; model?: string } } | undefined,
): ReviewRoute {
  const pick = (a: string | undefined, b: string | undefined): string | undefined => {
    const t = typeof a === 'string' ? a.trim() : ''
    if (t !== '') return t
    const u = typeof b === 'string' ? b.trim() : ''
    return u !== '' ? u : undefined
  }
  const provider = pick(configured.provider, header?.config?.provider)
  const model = pick(configured.model, header?.config?.model)
  if (provider === undefined || model === undefined) {
    throw new Error('no model route is configured for the reviewer')
  }
  const effort = typeof configured.reasoningEffort === 'string' ? configured.reasoningEffort.trim() : ''
  return effort !== '' ? { provider, model, reasoningEffort: effort } : { provider, model }
}
