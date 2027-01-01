/**
 * Shared strings. Text that more than one module must produce VERBATIM lives
 * here, so rewording one side cannot silently kill the other (code review
 * 2026-12-26, JUST-NAMING-IT 8/10).
 *
 * @module dsh-vibe-guard/strings
 */

/**
 * The shared head fragment that marks a reviewer FAILURE (timeout, no route,
 * unreadable output) rather than a verdict. `classifierHead` (gate/classifier-head.ts, gate/block-voice.ts) produces
 * it and `classifierDenyReason` (gate/classifier-head.ts, gate/block-voice.ts) keys its retry hint on it — one
 * constant so rewording either side cannot silently kill the other (Pass 2,
 * 2026-12-26).
 */
export const REVIEWER_FAILURE_HEAD = 'could not review it'

/**
 * The guard's own block voice (BUG-53/BUG-55): names the decider, states the
 * user never saw the call, and forbids workarounds. One definition — the gate's
 * `classifierDenyReason` builds every auto-tier block from it, and the
 * system-prompt guide (plugin/agent-guide.ts) quotes the same phrase via GUIDE_BLOCK_NOTE,
 * so the guide and the actual block text cannot drift.
 */
export function blockedLead(decider: string): string {
  return `Blocked by Vibe Guard (${decider}), NOT by the user — they never saw this call and no approval prompt exists in the auto tier.`
}

/**
 * The guide's note about the block phrase (plugin/agent-guide.ts). It quotes the lead from
 * `blockedLead` minus the decider name; a test asserts both sides carry the
 * same key phrases so the guide cannot describe a voice the gate no longer uses.
 */
export const GUIDE_BLOCK_NOTE = `("Blocked by Vibe Guard ... NOT by the user" = the reviewer's verdict, not a rejection.)`

/**
 * The agent's own store, NAMED once (issue 3, 2026-12-26) and referenced by
 * the rulesheet's deny and environment lines (reflect/builtin-rulesheet.ts): one definition, so
 * rewording one side cannot silently desync the other. Deliberately NOT a hard
 * allow of any path — the deterministic floors still gate the call.
 */
export const OWN_STORE = 'the agent\'s own store (memory, telemetry, audit logs)'

/**
 * The shared negation vocabulary. Two call sites check whether a mention is
 * negated, with deliberately different windows (they scan different shapes):
 *  - gate/user-mentions.ts `userNamed`: the needle sits in free chat text, so the check
 *    scans 80 chars BEFORE and 40 chars AFTER the mention, both sides;
 *  - user-text.ts `researchRequested`: the match is anchored and bounded by
 *    sentence ends (`[^.\n]`), so only the 40 chars BEFORE count — a wider
 *    before-window there would catch negations from unrelated sentences.
 * The WORD LIST is the drift-prone part, so it is defined once here and each
 * side keeps its own window. (Code review 2026-12-26, JUST-NAMING-IT 10.)
 */
export const NEGATION_SOURCE = String.raw`\b(don'?t|do\s+not|doesn'?t|never|no\s+longer|stop|avoid|refrain|without|no|not|please\s+don'?t)\b`

/** The escalation tool's registered name. `reflect/index.ts` re-exports it (gate/
 *  and the tests import it from there); it lives here so `SECRETS_HINT` below
 *  can interpolate it without reflect → strings.ts becoming circular
 *  (code review 2026-12-26, GROUP B). */
export const ESCALATE_TOOL = 'vibe_guard_escalate'

/**
 * The block text a secrets-tier read produces. policy/policy.ts imports this directly;
 * it used to live in reflect.ts and forced a policy → reflect import that only
 * existed for one string.
 */
export const SECRETS_HINT =
  `This touches a secrets path. The LLM reviewer decides whether this read serves the user's task. If it is refused and truly needed, call ${ESCALATE_TOOL} with the exact command and your reason: that asks the user. Do not retry another way.`

/**
 * Sanctioned alternatives for a blocked network call, keyed by what the call was
 * trying to do (network.ts `suggestedAlternative`). A denial that names the
 * alternative measurably improves model behaviour, so the strings live with the
 * other shared copy rather than inside network.ts's decision logic.
 */
export const NETWORK_ALTERNATIVES = {
  search: 'use the dsh web_search tool, then web_fetch a specific result',
  github: 'use the project-context code search, or ask the user to add github.com to the allowlist',
  generic: 'ask the user to add this domain to the per-session allowlist, or work from a local copy',
} as const