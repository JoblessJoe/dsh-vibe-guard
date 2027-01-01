/**
 * Reflect + escalate + auto-approval: the reviewer model that judges flagged
 * calls, its prompt, verdict storage and backstops.
 *
 * @module dsh-vibe-guard/reflect
 */

export type { ReviewInput, ReviewUsage, Reviewer, Rulesheet, Verdict, VerdictDetail } from './types.ts'
export { Reflector } from './reflector.ts'
export { FAILURE_COOLDOWN_MS } from './review-budget.ts'
export { type ReviewRoute, resolveReviewRoute } from './review-route.ts'
export { BUILTIN_RULES, mergedRulesheet, mergedRulesheetFull } from './builtin-rulesheet.ts'
export { REVIEW_SYSTEM } from './review-system-prompt.ts'
export { parseVerdict, parseVerdictDetail } from './verdict-parsing.ts'
export { neutralizeMarkers, neutralizeUntrusted } from './untrusted-text.ts'
export { reviewPrompt } from './review-prompt.ts'
export { semKey } from './sem-key.ts'
export { OWN_STORE } from '../strings.ts'
export { ESCALATE_TOOL, SECRETS_HINT } from '../strings.ts'
export const JUSTIFY_TOOL = 'vibe_guard_justify'
