/**
 * The tool that writes rules. Its own class is `rule-write`, which can never be
 * auto-allowed: the agent may propose a rule, only a confirmed call writes one.
 * Enforced in Policy.resolve, not by prompt politeness.
 */
export const RULE_TOOL = 'vibe_guard_rule'
/** The rulesheet-edit tool: same rule-write class, never auto-allowed. It replaces
 *  the user's editable rulesheet sections (allow/deny/environment free text). */
export const RULESHEET_TOOL = 'vibe_guard_rulesheet'
