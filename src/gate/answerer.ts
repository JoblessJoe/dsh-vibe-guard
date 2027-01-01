import type { VibeGuard } from '../guard/index.ts'
import { PRIOR_APPROVALS_TO_AUTO } from '../ledger.ts'
import { CHAT_TAG } from './chat-notes.ts'
import { decideAutoTier } from './auto-tier.ts'

type PendingRequest = NonNullable<ReturnType<VibeGuard['requestsByCall']['get']>>

/**
 * Answerer observer. The pipeline resolves `ask` through ctx.approval, so the gate
 * itself cannot see the outcome — but the documented answerer seam is the
 * `approval/request` waterfall, and a listener there can record what was decided
 * before delegating to the terminal answerer.
 *
 * This is the only path that can append to the trust ledger: the plugin observes a
 * user-sourced decision, it never creates one.
 */
export function createAnswerer(guard: VibeGuard) {
  return async function answerer(req: any, next: () => Promise<string>): Promise<string> {
    const scope = req.agent?.session?.id ?? 'session:anonymous'
    const request = guard.requestsByCall.get(req.callId)

    // Rule confirmations and explicit escalations are USER-confirmation flows: they
    // reach the UI at ANY tier — they are how the user grants authority. Everything
    // else at the `ask` tier also goes to the UI (guard off); at the auto tier it is
    // decided here with ZERO prompts.
    const userFlow = guard.currentTier(scope) !== 'auto'
      || (request !== undefined && (request.ruleId !== undefined || request.escalate !== undefined || request.rulesheet === true))
    const outcome = userFlow ? await next() : await decideAutoTier(guard, req, scope)
    // Telemetry: the final resolution of every ask — user click (ask tier) or
    // plugin decision (auto tier). Pairs with the gate's `ask` decision row.
    guard.emit('ask-outcome', scope, {
      outcome: String(outcome), tool: req.toolName ?? null, callId: req.callId ?? null,
    })
    if (outcome !== 'allowed-once') {
      settleRefusedCall(guard, req)
      return outcome
    }
    if (!userFlow) {
      settlePluginDecidedAllow(guard, scope, req)
      return outcome
    }
    recordUserApproval(guard, scope, req, request)
    if (request !== undefined) applyApprovedRequest(guard, scope, req, request)
    return outcome
  }
}

/**
 * Refused: settle the per-call bookkeeping (review B14) — but KEEP the
 * autoDecisions entry: the post-execute rewriter needs the classifier-voice
 * reason to replace the harness's synthesized text with it.
 */
function settleRefusedCall(guard: VibeGuard, req: any): void {
  if (req.callId === undefined) return
  guard.requestsByCall.delete(req.callId)
  guard.commandByCall.delete(req.callId)
  guard.rulesByCall.delete(req.callId)
  guard.rulesheetProposalsByCall.delete(req.callId)
}

/**
 * Plugin-decided allow (reviewer / benign class / plugin_manager): settle and
 * clean up — but NEVER touch the ledger. Only user-sourced decisions append
 * there; a reviewer allow is audit-only (provenance `reviewer` was recorded
 * in decideAutoTier) and must never become a grant or a network/domain rule.
 */
function settlePluginDecidedAllow(guard: VibeGuard, scope: string, req: any): void {
  if (req.callId === undefined) return
  guard.capabilities.settle(scope, req.callId)
  guard.requestsByCall.delete(req.callId)
  guard.commandByCall.delete(req.callId)
  guard.rulesByCall.delete(req.callId)
  guard.rulesheetProposalsByCall.delete(req.callId)
  guard.autoDecisions.delete(req.callId)
}

/**
 * Record: this is the only path that can append to the trust ledger —
 * the plugin observes a user-sourced decision, it never creates one.
 * Only what the GUARD asked counts (review B3): a host approval the guard
 * never saw (no recorded request) is not guard evidence — counting it toward
 * the N-approvals rule minted a dead ''-fingerprint grant.
 */
function recordUserApproval(guard: VibeGuard, scope: string, req: any, request: PendingRequest | undefined): void {
  if (request !== undefined) {
    guard.ledger.append({
      id: req.id ?? req.callId ?? crypto.randomUUID(),
      at: Date.now(),
      tool: req.toolName,
      command: req.reason ?? '',
      fingerprint: request.fingerprint,
      scope,
      outcome: 'approved' as const,
      reason: req.reason ?? 'approved by the answerer',
      provenance: 'approval-click' as const,
    }, 'approval-click')
  }
  guard.capabilities.settle(scope, req.callId)
  if (req.callId !== undefined) {
    guard.requestsByCall.delete(req.callId)
    guard.commandByCall.delete(req.callId)
  }
}

/** What a user-approved request changes: an escalation, a rule, a rulesheet, a domain, a standing grant. */
function applyApprovedRequest(guard: VibeGuard, scope: string, req: any, request: PendingRequest): void {
  // A USER-approved escalate call records the one-shot escalation. Nothing else may.
  if (request.escalate !== undefined && guard.reflect !== null) {
    guard.reflect.addEscalation(scope, request.escalate)
    guard.emit('escalation-approved', scope, { fingerprint: request.escalate, command: req.reason ?? '' })
    return
  }
  if (request.ruleId !== undefined && req.callId !== undefined) writeConfirmedRule(guard, scope, req.callId)
  if (request.rulesheet === true && req.callId !== undefined) writeConfirmedRulesheet(guard, scope, req.callId)
  if (request.host !== null) grantDomain(guard, scope, request.host)
  mintStandingGrantAfterRepeats(guard, scope, request)
}

/**
 * A confirmed rule call is the only path that writes a rule. The user's own
 * wording becomes the rule text; the agent's phrasing stays as the request.
 */
function writeConfirmedRule(guard: VibeGuard, scope: string, callId: string): void {
  const id = guard.rulesByCall.get(callId)
  const rule = id !== undefined ? guard.rules.view().find((r) => r.id === id) : undefined
  if (rule !== undefined) {
    const wording = guard.userText?.wordingOf(scope, rule.text) ?? rule.text
    guard.rules.confirm(rule.id, scope, wording)
    guard.emit('rule-write', scope, {
      ruleId: rule.id, action: rule.action, target: rule.target, effect: rule.effect,
      ruleScope: rule.scope, sessionId: rule.sessionId, text: rule.text,
    })
  }
  guard.rulesByCall.delete(callId)
}

/**
 * A CONFIRMED rulesheet call is the only agent-side path that writes the
 * editable rulesheet. The proposal was recorded at ask time; the confirmed
 * call writes it through the store (sanitized, capped). A rejected call
 * never reaches here.
 */
function writeConfirmedRulesheet(guard: VibeGuard, scope: string, callId: string): void {
  const proposal = guard.rulesheetProposalsByCall.get(callId)
  guard.rulesheetProposalsByCall.delete(callId)
  if (proposal === undefined) return
  const res = guard.rulesheets.save(proposal)
  if (res.ok) {
    guard.emit('rulesheet-write', scope, {
      allow: res.user.allow.length, deny: res.user.deny.length, environment: res.user.environment.length,
    })
  }
}

/** A network approval is a domain grant for the session. */
function grantDomain(guard: VibeGuard, scope: string, host: string): void {
  guard.network.allow(scope, host, 'approval')
  guard.emit('domain-grant', scope, { host, source: 'approval' },
    `${CHAT_TAG} domain ${host} added to this session's network allowlist (approved).`)
}

/**
 * A one-shot approval is NOT a grant: `allowed-once` applies only to that
 * request. A persistent grant appears only after N identical prior approvals
 * (or an explicit user action in the UI) — never from the answerer deciding
 * on its own.
 */
function mintStandingGrantAfterRepeats(guard: VibeGuard, scope: string, request: PendingRequest): void {
  if (guard.ledger.countApproval(request.fingerprint, request.scope) < PRIOR_APPROVALS_TO_AUTO) return
  guard.ledger.grant(request.fingerprint, scope, 'approval')
  // BUG-63: carry the fingerprint so `revoke` can find this grant again.
  guard.capabilities.grant(request.tool, request.capability, scope, 'approval', request.fingerprint)
  guard.emit('grant-minted', scope, { fingerprint: request.fingerprint, tool: request.tool, capability: request.capability, after: PRIOR_APPROVALS_TO_AUTO },
    `${CHAT_TAG} after ${PRIOR_APPROVALS_TO_AUTO} identical approvals, a standing grant now lets this exact command run without asking (revoke it from the Vibe Guard tab).`)
}
