import { capabilityFor } from '../capabilities.ts'
import type { Mode, Resolution } from '../policy/index.ts'
import type { GateCall } from './gate-call.ts'
import { CHAT_TAG, chatNote, inertLine } from './chat-notes.ts'
import { ruleTargetPath } from './rule-target.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from './user-named-project.ts'

/** Ask the policy what to do with this call (allow, ask or deny). */
export function resolvePolicyForCall(c: GateCall): Resolution {
  const { guard, exec, args, scope, root, project, isRule, call } = c
  const host = call.hosts[0] ?? null
  return guard.policy.resolve({
    cls: call.cls,
    fingerprint: call.fingerprint,
    scope,
    host,
    // BUG-57: the allowlist check runs over EVERY host of a compound command.
    hosts: call.hosts,
    tool: exec.name,
    command: call.summary,
    capability: capabilityFor(call.cls, call.paths[0] ?? host),
    // A rule is keyed on its action and its resolved target, so a deny rule for
    // folder x covers a write inside x from any tool.
    path: isRule ? ruleTargetPath(args, root) : (call.paths[0] ?? null),
    paths: isRule ? undefined : call.paths,
    ruleAction: isRule ? String(args.action ?? '') : call.fingerprint,
    commandPart: call.commandPart,
    opaque: call.opaque,
    insideWorkspace: call.insideWorkspace,
    webResearch: guard.userText?.webResearchActive(scope) === true,
    project,
  })
}

/**
 * Guard off (ask tier): the host's own rules decide everything — EXCEPT the
 * three things that are never lifted: the secrets review, the rule-write
 * confirmation, and a user deny rule. A deny rule is permanent across tier
 * changes (policy/policy.ts: "nothing, including a later allow rule or a tier
 * change, lifts it") — the old stand-down overwrote policy `deny` to `auto`
 * and silently allowed `rm -rf <denied-path>` at the ask tier (BUG-59).
 * (The gate used to stand down completely here, which also left
 * `cat ~/.ssh/id_rsa` to the host sandbox — and workspace-write does not block
 * reads outside the workspace.)
 */
export function applyAskTierStandDown(c: GateCall, mode: Mode, reason: string): { mode: Mode; reason: string } {
  const { guard, scope, call, isRule } = c
  if (guard.currentTier(scope) === 'ask' && call.cls !== 'secrets' && call.cls !== 'rule-write' && !isRule && mode !== 'deny') {
    return {
      mode: 'auto',
      reason: "auto: Vibe Guard is off — the host's own rules decide. Only the secrets review, rule writes and user deny rules keep their guard.",
    }
  }
  return { mode, reason }
}

/**
 * User-named project fast-path (2026-12-28): "pls change the code in
 * project X" — when the user's own recent messages name the target project,
 * reads and writes inside it are never blocked or flagged, whatever class
 * the call carries. The user's typed request is the authority (same
 * principle as the plugin_manager fast-path). A deny rule (user deny, or
 * any rule that resolved to mode deny) still wins: this check runs AFTER
 * policy resolution and refuses to touch a deny verdict. Destructive,
 * secrets and rule-write keep their own gating and are NOT covered.
 * Returns the replacement reason when the fast-path applies.
 */
export function userNamedProjectReason(c: GateCall, mode: Mode): string | undefined {
  const { guard, exec, scope, call } = c
  if (!(mode === 'ask' && USER_PROJECT_CLASSES.has(call.cls) && call.opaque !== true
    && userNamedProject(guard, scope, call.paths))) return undefined
  // Visible, not silent: this skips review, so the chat says which path rode it.
  chatNote(guard, exec.callId, `${CHAT_TAG} allowed without review: you named this project in your messages (${inertLine(call.paths[0] ?? call.summary)}).`, false)
  return `auto: the user named this project in their own messages — reads/writes inside it are never blocked.`
}
