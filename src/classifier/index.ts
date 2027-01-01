/**
 * Command classifier — the vibe-check stage.
 *
 * Parses the FULL command string. Never prefix-matches: `rm -rf ${x}` and
 * `curl $(echo evil)` are not the same as `rm -rf build/` or `curl https://x`,
 * so anything containing substitution, variables, or unquoted expansion is
 * treated as one unparseable unit and classified conservatively.
 *
 * @module dsh-vibe-guard/classifier
 */

export { CLASS_STRICTNESS, type EffectClass } from './effect-class.ts'
export { RULE_TOOL, RULESHEET_TOOL } from './rule-tools.ts'
export type { ClassifiedCall } from './classified-call.ts'
export { classify } from './classify.ts'
export { splitCommand } from './command-splitting.ts'
export { words } from './shell-words.ts'
export { UNRESOLVED_HOST, normalizeHost } from './hosts.ts'
export { namesGuardApi } from './guard-api.ts'
export { dumpsEnvironment, hidesExecution } from './hidden-execution.ts'
export { classifyPath, resolvePath } from './paths.ts'
export { SECRET_PATTERNS, SECRET_PREFIXES, isSecretPath, matchesSecretName } from './secret-paths.ts'
