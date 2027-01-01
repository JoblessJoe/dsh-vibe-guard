import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { Reflector, mergedRulesheet, mergedRulesheetFull } from '../reflect/index.ts'
import { collectProjectRules } from '../project-rules.ts'
import { setCapped } from '../consts.ts'
import { logWarn } from '../log.ts'
import type { AutoReviewConfig } from './auto-review-config.ts'
import { createReviewer, type ReviewRoutePin } from './review-model-call.ts'

/** What the rest of the wiring needs back from the reviewer setup. */
export interface AutoReviewWiring {
  /** Per-session reviewer route pins, set through the review-route API. */
  sessionRoutes: Map<string, ReviewRoutePin>
  /** Snapshot the session's project rules; called when its first user message arrives. */
  pinProjectRules: (scope: string) => void
}

/**
 * The auto-approval reviewer. It fires automatically from the gate at block time
 * (gate/), on the session's own model route unless a dedicated one is configured.
 * It sees ONLY the user's typed messages and the bare call — never the agent's
 * prose or tool outputs (Anthropic measured that including them degrades the
 * judgment: rationalizations and injection). Any failure blocks the call outright —
 * the auto tier never prompts; a blocked agent must explain to the user.
 */
export function installAutoReview(ctx: Context, core: VibeGuard, cfg: AutoReviewConfig): AutoReviewWiring {
  core.autoReview = {
    enabled: cfg.enabled !== false,
    // `exec` is reviewed too: with the opaque-command floor, an unparseable call
    // (a `-c` payload, a variable) is an ask, and the reviewer is what lets a
    // routine one through without a prompt — more reviewer calls, fewer interruptions.
    // `secrets` is reviewed too (BUG-54): a secrets-path call is an ask, not a hard
    // block, and the reviewer judges whether the read serves the user's task.
    classes: new Set(cfg.classes ?? ['network', 'outside-workspace', 'destructive', 'exec', 'secrets']),
  }
  // A per-session pin for ONE session's reviews (the deployment config is the
  // default for every session; this overrides it for a single session only).
  // Set through POST /api/dsh-vibe-guard/review-route; cleared with an empty
  // body. Precedence: pin > deployment config > the session's own route.
  const sessionRoutes = new Map<string, ReviewRoutePin>()
  // The rulesheet: the user's standing rules merged over the built-in ones. The
  // built-ins are ALWAYS present — config cannot remove them, only add (BUG-60).
  const rulesheet = mergedRulesheet(cfg.rulesheet ?? {})
  core.reflect = new Reflector(createReviewer(ctx, core, cfg, sessionRoutes),
    cfg.maxConsecutiveFailures ?? 3, cfg.maxPerSession ?? 200, rulesheet, cfg.sampleRate ?? 1)
  // LIVE rulesheet: the store is read at review time, so an edit (Web UI or a
  // confirmed vibe_guard_rulesheet call) reaches the next review without a
  // restart. Config rules still win over store lines on conflicts; the
  // built-in floor is always re-added (BUG-60).
  core.reflect.rulesheetResolver = () => mergedRulesheetFull(cfg.rulesheet ?? {}, core.rulesheets.view())
  return { sessionRoutes, pinProjectRules: installProjectRules(core, cfg) }
}

/**
 * PROJECT RULES (TODO 2026-12-26): opt-in. When `autoReview.projectRules` is
 * configured, the reviewer reads the session's rules files at review time —
 * its workspace AGENTS.md plus the configured `files` — so the reviewer lives
 * by the SAME rules the agent does, instead of the old hardcoded personal
 * sheet that BUILTIN_RULES carried. The resolver runs inside Reflector.justify
 * (mtime-cached, char-capped) and `core.sessionRoot` (already set for MED-3)
 * resolves the workspace root per session. Not configured → no resolver, no
 * change to the prompt.
 *
 * PINNED per session: the agent can edit the workspace's AGENTS.md (workspace-write),
 * so a live read would let it write its own pre-approvals and then ask the reviewer.
 * The rules are snapshotted when the session's FIRST user message arrives (before
 * the agent has acted) and that snapshot is used for the whole session; a
 * user edit applies from the next session. Returns the pinning function.
 */
function installProjectRules(core: VibeGuard, cfg: AutoReviewConfig): (scope: string) => void {
  if (cfg.projectRules === undefined) return () => {}
  const prCfg = cfg.projectRules
  const pinned = new Map<string, ReturnType<typeof collectProjectRules>>()
  core.reflect!.projectRules = (scope) => {
    const hit = pinned.get(scope)
    if (hit !== undefined) return hit
    const rules = collectProjectRules(prCfg, core.sessionRoot?.(scope) ?? null)
    setCapped(pinned, scope, rules)
    return rules
  }
  return (scope) => {
    if (pinned.has(scope)) return
    try { setCapped(pinned, scope, collectProjectRules(prCfg, core.sessionRoot?.(scope) ?? null)) }
    catch (e) { logWarn('project-rules', `could not read the project rules for session ${scope}`, e) }
  }
}
