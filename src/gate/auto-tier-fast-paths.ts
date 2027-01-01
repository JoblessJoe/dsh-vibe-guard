import { BENIGN, NEVER_REVIEWABLE, PM_READONLY } from './call-classes.ts'
import { userNamed } from './user-mentions.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from './user-named-project.ts'
import { allow, reject, type AutoTierCall } from './auto-tier-call.ts'

/**
 * Parse the `plugin_manager {json}` payload embedded in an approval reason.
 * Brace-matched scan instead of a greedy /\{.*\}/: with more than one embedded
 * object or trailing text the greedy match fails to parse and silently degrades
 * to "the reviewer sees the raw reason" (review B15). null = unparseable.
 */
function embeddedJson(reason: string): { action?: unknown; target?: unknown } | null {
  const start = reason.indexOf('{')
  if (start < 0) return null
  let depth = 0
  for (let i = start; i < reason.length; i++) {
    if (reason[i] === '{') depth++
    else if (reason[i] === '}' && --depth === 0) {
      try { return JSON.parse(reason.slice(start, i + 1)) as { action?: unknown; target?: unknown } }
      catch { return null }
    }
  }
  return null
}

/**
 * The host's plugin_manager escalates on EVERY action (packages/boot/
 * plugin-manager/src/tools.ts), even a read-only list. Read-only actions are
 * free; mutating actions are free when the user's own messages name them (the
 * tool spec requires explicit consent for installs); everything else goes to
 * the reviewer. The request carries no arguments — only the reason,
 * which embeds `plugin_manager {json}` — so the action is parsed out of it.
 */
export function pluginManagerFastPath(c: AutoTierCall): string | undefined {
  if (c.req.toolName !== 'plugin_manager') return undefined
  const { guard, scope, reason } = c
  let action = ''
  let target = ''
  const parsed = embeddedJson(reason)
  if (parsed !== null) {
    action = String(parsed.action ?? '')
    target = String(parsed.target ?? '')
  } else {
    // R3: the action/target ride in a `plugin_manager {json}` payload embedded
    // in the host's reason STRING. When that payload cannot be parsed the
    // userNamed fast-path below dies silently — action/target stay '' and
    // the call falls through to the reviewer. That is a host-contract break
    // worth seeing, so log it (raw reason, truncated) instead of failing quiet.
    guard.emit('plugin-manager-parse-fail', scope, {
      reason: reason.slice(0, 500), tool: c.req.toolName,
    })
  }
  if (PM_READONLY.has(action)) return allow(c, 'auto: read-only plugin-manager action — free with the guard on.')
  const asked = guard.userText?.recent(scope, 5) ?? []
  // A mention counts only when the user did NOT negate it: "do NOT install
  // dsh-foo" must not read as authorization for `install_bundle dsh-foo`.
  const named = (target !== '' && userNamed(asked, target))
    || (action !== '' && userNamed(asked, action))
  return named ? allow(c, 'auto: the user named this plugin action in their own messages.') : undefined
}

/**
 * User-named project fast-path (2026-12-28): the same rule the gate runs
 * before the call ever reaches the auto tier, applied here for the escalation
 * retry (the gate's fast-path only runs on a fresh call). Reads/writes inside
 * a project the user's own messages name are never blocked.
 */
export function userNamedProjectFastPath(c: AutoTierCall): string | undefined {
  const { cmdInfo, guard, scope } = c
  if (cmdInfo !== undefined && USER_PROJECT_CLASSES.has(cmdInfo.cls) && cmdInfo.opaque !== true
    && userNamedProject(guard, scope, cmdInfo.paths ?? [])) {
    return allow(c, 'auto: the user named this project in their own messages — reads/writes inside it are never blocked.')
  }
  return undefined
}

/**
 * The deterministic floor (BUG-54): only the never-reviewable classes are
 * blocked without consulting the reviewer. Catastrophic commands are NOT a
 * hard block any more — they go to the LLM, which judges them like everything
 * else. A user deny rule (checked above) still wins.
 * The deterministic layer already judged a benign call safe (e.g. a read-only
 * command whose sandbox escalation is a formality): let it through. NOT for an
 * opaque call — unparseable is not "judged safe" (BUG-67); the reviewer decides.
 * Scope note (2026-12-28): the configured classes knob no longer blocks
 * calls outside it here — the reviewer judges them too ("call them more often").
 */
export function deterministicFloor(c: AutoTierCall): string | undefined {
  const { cmdInfo } = c
  if (cmdInfo === undefined) return undefined
  if (NEVER_REVIEWABLE.has(cmdInfo.cls)) {
    return reject(c, 'deterministic policy', `the deterministic policy refused it (a ${cmdInfo.cls} call is never reviewable)`)
  }
  if (BENIGN.has(cmdInfo.cls) && cmdInfo.opaque !== true) return allow(c, 'auto: the deterministic layer judged this class safe; the escalation is a formality.')
  return undefined
}
