import type { ProjectRulesConfig } from '../project-rules.ts'


/**
 * Auto-approval reviewer config. The reviewer is a separate model call that fires
 * ONLY when the deterministic gate would block — that is the efficiency argument
 * against dsh Auto mode, which reviews every call.
 *
 * ROUTE: `provider`/`model` default to the SESSION's own model route: on a box
 * where the chat model already fills VRAM, a second model does not fit, and the
 * review call is rare enough (only flagged calls) that the session route is the
 * right default. Set them only when there is spare capacity for a dedicated
 * small model ("a spare small model on a box with VRAM to spare"). Each field is
 * independent: setting only `model` pins the model on the session's provider,
 * and vice versa. An unset or blank field falls back to the session route. At
 * startup the configured provider/model are checked against the host's model
 * registry and a mismatch is a logged warning (fail-soft — catalog membership
 * does not constrain routing, so a typo warns instead of disabling reviews).
 * A pin for ONE session (a session that should review on another model than the
 * deployment default) is set per session through
 * `POST /api/dsh-vibe-guard/review-route` and clears with an empty body.
 *
 * FREQUENCY: reviews fire only on FLAGGED calls (deliberate). The knobs below
 * tune how often that is: `classes` (which effect classes consult the reviewer
 * at all), `sampleRate` (what fraction of the flagged calls actually get a
 * review), `maxPerSession` (runaway cap) and `maxConsecutiveFailures`
 * (broken-route backstop). Defaults = today's behavior: every flagged call in
 * the configured classes is reviewed, up to the caps.
 */
export interface AutoReviewConfig {
  /** Default true. False = blocks go straight to the user (old behavior). */
  enabled?: boolean
  /** Optional route override; omit to review on the session's own model. */
  provider?: string
  model?: string
  /**
   * Adapter-owned reasoning effort for the review call (e.g. a thinking model's
   * low/medium effort id). Optional; omitted = the adapter's default. Only
   * carried when set — never invented, because effort ids are per-model.
   */
  reasoningEffort?: string
  /** Abort the review after this long, then fail closed to ask. Default 30s
   *  (was 15s: telemetry showed 9 fail-closed timeouts and a p99 right at the
   *  old cap — the local model can take >15s on a long prompt). */
  timeoutMs?: number
  /**
   * Which effect classes consult the reviewer. INFORMATIONAL since 2026-12-28
   * (2026-12-28): with the reviewer ON it judges EVERY flagged call, not just these —
   * "call them more often; they make better project-scoped decisions than hard
   * coded rules". The knob still shapes the deterministic tier (auto/ask/deny)
   * and is shown in the tab, but no longer hard-blocks anything itself.
   * Default: the SOFT trio.
   */
  classes?: string[]
  /**
   * What fraction of the FLAGGED calls the reviewer sees, in [0,1]. Default 1 =
   * every flagged call is reviewed (today's behavior). Lower = sample: a
   * skipped call is not judged softer, it blocks like any unreviewed
   * deterministic refusal. 0 = the reviewer never fires (same effect as
   * `enabled: false`, kept on the frequency axis).
   */
  sampleRate?: number
  /** Runaway guard: max auto-reviews per session. Default 200 (every flagged call is reviewed, so 50 was reachable in one long session). */
  maxPerSession?: number
  /** Consecutive reviewer failures after which the session stops auto-reviewing. Default 3. */
  maxConsecutiveFailures?: number
  /**
   * The rulesheet: standing allow / deny / environment rules the user wrote for
   * the reviewer. An allow rule is a standing authorization (the user already
   * decided), a deny rule a standing refusal. The built-in memory rule is always
   * present and cannot be removed. Merged with BUILTIN_RULES at review time.
   */
  rulesheet?: { allow?: string[]; deny?: string[]; environment?: string[] }
  /**
   * PROJECT RULES (TODO 2026-12-26): inject the project's own rules files — the
   * session workspace's AGENTS.md plus any `files` listed here — into the
   * reviewer prompt, so the reviewer judges against the SAME rules the agent
   * lives by instead of the old hardcoded personal sheet. Opt-in: the resolver
   * is only installed when this block is present. See project-rules.ts for the
   * budget and the file selection; the total injected text is char-capped.
   */
  projectRules?: ProjectRulesConfig
}
