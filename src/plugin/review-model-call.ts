import type { Context } from '@deepseek-ai/cordis'
import { BlockAssembler } from '@deepseek-ai/dsh-llm'
import type { VibeGuard } from '../guard/index.ts'
import { REVIEW_SYSTEM, parseVerdictDetail, resolveReviewRoute, reviewPrompt, type ReviewInput, type ReviewRoute } from '../reflect/index.ts'
import type { AutoReviewConfig } from './auto-review-config.ts'

/** A per-session override of the reviewer's model route. */
export type ReviewRoutePin = { provider?: string; model?: string; reasoningEffort?: string }

type UsageReport = { input: number; output: number; total: number; cacheRead: number | null }
type OnUsage = (u: UsageReport | null) => void

/**
 * Build the reviewer the Reflector calls: one model call per flagged call, on
 * the session's own route unless a dedicated one (or a per-session pin) is
 * set. Precedence: pin > deployment config > the session's own route.
 */
export function createReviewer(ctx: Context, core: VibeGuard, cfg: AutoReviewConfig, sessionRoutes: Map<string, ReviewRoutePin>) {
  const reviewTimeoutMs = cfg.timeoutMs ?? 30_000
  return async (input: ReviewInput, signal?: AbortSignal, onUsage?: OnUsage) => {
    const route = routeFor(core, cfg, sessionRoutes, input)
    // Timeout: a hung reviewer route must not stall the tool call. Abort → the
    // stream throws → justify() counts a failure → fail closed to ask.
    const prompt = reviewPrompt(input)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), reviewTimeoutMs)
    const combined = signal !== undefined && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([controller.signal, signal])
      : controller.signal
    try {
      return await streamVerdict(ctx, core, input, route, prompt, combined, onUsage)
    } catch (e) {
      core.emit('review', input.scope, {
        provider: route.provider ?? null, model: route.model ?? null,
        ...(input.callId !== undefined ? { callId: input.callId } : {}),
        command: input.command, cls: input.cls, prompt, error: String(e),
      })
      // Our own timeout, not a caller cancel: say so, instead of a bare AbortError.
      if (controller.signal.aborted && signal?.aborted !== true) throw new Error(`the review timed out after ${Math.round(reviewTimeoutMs / 1000)}s`)
      throw e
    } finally {
      clearTimeout(timer)
    }
  }
}

function routeFor(core: VibeGuard, cfg: AutoReviewConfig, sessionRoutes: Map<string, ReviewRoutePin>, input: ReviewInput): ReviewRoute {
  // B8: prefer the exec this review was called for — the shared scope slot can
  // be swapped by a concurrent same-scope call between set and read.
  const exec = input.exec ?? core.execByScope.get(input.scope)
  const header = exec?.agent?.session?.requestHeader?.() as { config?: { provider?: string; model?: string } } | undefined
  const pin = sessionRoutes.get(input.scope)
  return resolveReviewRoute(
    { provider: pin?.provider ?? cfg.provider, model: pin?.model ?? cfg.model, reasoningEffort: pin?.reasoningEffort ?? cfg.reasoningEffort },
    header,
  )
}

/** Stream the review call, report its usage and emit the transparency event. */
async function streamVerdict(ctx: Context, core: VibeGuard, input: ReviewInput, route: ReviewRoute, prompt: string, signal: AbortSignal, onUsage?: OnUsage) {
  const stream = (ctx as any).llm.stream({
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort !== undefined ? { reasoningEffort: route.reasoningEffort } : {}),
    system: REVIEW_SYSTEM,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    temperature: 0,
    sessionId: input.scope,
    purpose: 'vibe-guard-review',
    signal,
  })
  const asm = new BlockAssembler()
  for await (const chunk of stream) asm.push(chunk)
  // Telemetry: what this review cost. Usage travels through the callback —
  // never a shared field, which raced between concurrent reviews. Null when
  // no usage chunk came.
  const u = asm.usage
  onUsage?.(u === undefined ? null
    : { input: u.inputTokens, output: u.outputTokens,
        total: u.totalTokens ?? u.inputTokens + u.outputTokens,
        cacheRead: u.cacheReadTokens ?? null })
  const text = asm.blocks().filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
  const detail = parseVerdictDetail(text)
  // Full transparency: the exact prompt the reviewer saw and its raw answer.
  core.emit('review', input.scope, {
    provider: route.provider ?? null, model: route.model ?? null,
    tokens: u === undefined ? null : { input: u.inputTokens, output: u.outputTokens },
    ...(input.callId !== undefined ? { callId: input.callId } : {}),
    command: input.command, cls: input.cls, system: REVIEW_SYSTEM, prompt, answer: text,
    verdict: typeof detail === 'string' ? detail : detail.v,
  })
  return detail
}
