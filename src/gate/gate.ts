/**
 * The vibe-check stage: one ordered pre-execute listener.
 *
 * Kept separate from the cordis wiring so the decision path can be tested without
 * a runtime. Precedence inside the listener:
 *
 *   deny?  → {kind:'deny'}
 *   ledger hit (user-sourced)? → {kind:'allow'}
 *   class default auto? → {kind:'allow'}
 *   else → {kind:'ask'}   (resolved by ctx.approval; fails closed without an answerer)
 *
 * @module dsh-vibe-guard/gate
 */

import { classify, resolvePath, RULE_TOOL, RULESHEET_TOOL } from '../classifier/index.ts'
import { ESCALATE_TOOL, semKey } from '../reflect/index.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from '../guard/index.ts'
import { projectKeyOf } from '../rules.ts'
import { setCapped } from '../consts.ts'
import type { GateCall } from './gate-call.ts'
import type { GateDecision, GateExec } from './gate-types.ts'
import { aliasTool } from './tool-alias.ts'
import { askUserToEscalate } from './escalate-request.ts'
import { recordStandDown } from './inert-stand-down.ts'
import { rememberClassifiedCall } from './classified-call-memo.ts'
import { createEscalationExit } from './sandbox-escalation.ts'
import { allowAgentMemoryCall, allowUserApprovedSecretsCall } from './early-allows.ts'
import { applyAskTierStandDown, resolvePolicyForCall, userNamedProjectReason } from './policy-verdict.ts'
import { buildDecisionRow } from './decision-row.ts'
import { denyByPolicy } from './policy-deny.ts'
import { adoptEarlierRefusal, allowOnStoredReviewerVerdict, consultReviewerAtGate } from './reviewer-consult.ts'
import { blockInAutoTier } from './auto-tier-block.ts'
import { askUser } from './pending-ask.ts'

/**
 * Build the listener. `next()` is the pipeline's terminal default, which allows.
 * The pipeline itself resolves `ask` through ctx.approval; the gate does not.
 */
export function createGate(guard: VibeGuard) {
  return async function gate(exec: GateExec, next: () => Promise<GateDecision>): Promise<GateDecision> {
    if (exec.signal?.aborted) return { kind: 'cancel' }
    exec = aliasTool(exec)
    // R13: the decision rows say `write`/`bash`; the sink adds the real tool and all paths from here.
    if (exec.aliasOf !== undefined && exec.callId !== undefined) setCapped(guard.callMeta, exec.callId, { aliasOf: exec.aliasOf, ...(exec.paths !== undefined ? { paths: exec.paths } : {}) })

    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    // The rule tools are gated too: their class is rule-write and can never be
    // auto-allowed, so a rule/rulesheet proposal always reaches the user.
    const isRule = exec.name === RULE_TOOL || exec.name === RULESHEET_TOOL
    const isEscalate = exec.name === ESCALATE_TOOL
    if (!isCommand && !isPath && !isRule && !isEscalate) {
      // R15: not gated, but not silent either — a cheap rate-limited record that it ran.
      guard.observeUngated(exec.agent?.session?.id ?? 'session:anonymous', exec.name, exec.arguments)
      return next()
    }
    if (isEscalate) return askUserToEscalate(guard, exec)

    // Intervene only when the Vibe Guard preset is selected: tier not off AND the host sandbox is its preset.
    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const session = exec.agent?.session
    const scope = session?.id ?? 'session:anonymous'
    if (!guard.hostIsPreset(scope)) {
      recordStandDown(guard, exec, args, scope)
      return next()
    }
    const root = session?.header?.cwd ?? process.cwd()
    const t0 = performance.now()
    const call = classify(exec.name, args, root, (p) => resolvePath(p))
    // `scope: 'project'` rules key on the workspace root, so they apply across
    // every session opened in this checkout.
    const project = projectKeyOf(root)
    rememberClassifiedCall(guard, exec.callId, { isCommand, args, call, scope, root })

    const escalation = createEscalationExit(guard, exec, args, scope, isCommand || isPath, next)
    const c: GateCall = {
      guard, exec, args, scope, root, project, isCommand, isRule, call, t0,
      sandboxField: escalation.sandboxField,
      wantsEscalation: escalation.wantsEscalation,
      allowOrBlockEscalation: escalation.allowOrBlockEscalation,
    }

    const early = allowAgentMemoryCall(c) ?? allowUserApprovedSecretsCall(c)
    if (early !== undefined) return early

    const resolution = resolvePolicyForCall(c)
    let { mode, reason } = applyAskTierStandDown(c, resolution.mode, resolution.reason)
    const namedProjectReason = userNamedProjectReason(c, mode)
    if (namedProjectReason !== undefined) {
      mode = 'auto'
      resolution.provenance = 'user-instruction'
      reason = namedProjectReason
    }

    // The audit row is recorded ONCE per call, at the terminal point, with the
    // FINAL outcome (policy deny/auto, reviewer allow, auto-tier conversion deny,
    // or a genuine ask). Recording here would double-count every call that the
    // reviewer or the auto-tier conversion later re-decides.
    const decision = buildDecisionRow(c, mode, reason, resolution)
    if (mode === 'deny') return denyByPolicy(c, decision, resolution)
    if (mode === 'auto') {
      // With a pending escalation the FINAL outcome is not yet known — the
      // escalation decision (decideAutoTier) records the single audit row.
      if (!c.wantsEscalation) guard.audit.record(decision)
      return c.allowOrBlockEscalation()
    }

    // Soft block: a reviewer verdict may allow it, else the user is asked. No bounce.
    const sem = semKey(call.cls, call.paths, call.opaque)
    adoptEarlierRefusal(c, sem)
    const storedAllow = allowOnStoredReviewerVerdict(c, decision)
    if (storedAllow !== undefined) return storedAllow
    const review = await consultReviewerAtGate(c, decision, resolution, sem)
    if (review.allowed !== undefined) return review.allowed

    if (guard.currentTier(scope) === 'auto' && !isRule) return blockInAutoTier(c, decision, resolution, review.sampledOut)
    return askUser(c, decision, resolution)
  }
}
