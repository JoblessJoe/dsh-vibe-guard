/**
 * dsh-vibe-guard — the middle permission tier between workspace-write and
 * danger-full-access.
 *
 * Policy layer only: no core changes, no new sandbox backend, no named permission
 * preset (`custom` and `auto` are reserved names in the permission-presets config
 * table and custom presets cannot be persisted). It layers on the two real knobs —
 * `workspace-write` + `ask` — and adds four things dsh does not have:
 *
 *   1. a command classifier as a `tools/pre-execute` listener (the vibe-check stage),
 *   2. a secrets review that the LLM decides (no hard deny tier; a user deny rule
 *      still wins),
 *   3. default-deny network gating with a per-session domain allowlist,
 *   4. per-tool capability declarations with per-session grants,
 *   plus an append-only, agent-unwritable trust ledger where "always allow" is
 *   scoped to the exact parsed command, not a glob.
 *
 * The plugin entry: src/plugin/ is the only part that touches the harness
 * runtime; the policy core (src/guard.ts) is plain classes so the decision path
 * can be driven against the real tools pipeline in tests.
 *
 * @module dsh-vibe-guard
 */

import type { VibeGuardView } from './guard/index.ts'
import type { Decision, Outcome, Provenance } from './audit.ts'
import type { Tier } from './tier.ts'
import type { EffectClass } from './classifier/index.ts'
import type { AutoReviewConfig } from './plugin/auto-review-config.ts'

export { name, Config, inject } from './plugin/plugin-config.ts'
export { guideText } from './plugin/agent-guide.ts'
export { apply } from './plugin/apply-plugin.ts'
export { VibeGuardService } from './plugin/vibe-guard-service.ts'
export type { EffectClass, Decision, Provenance, Outcome, Tier, VibeGuardView, AutoReviewConfig }
export { createGate, createAnswerer, createDenialRewriter } from './gate/index.ts'
export { resolvePath } from './classifier/index.ts'
export { VibeGuard } from './guard/index.ts'
