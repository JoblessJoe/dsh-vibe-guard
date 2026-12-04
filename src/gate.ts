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

import { CATASTROPHIC } from './reflect.ts'
import { classify, resolvePath, RULE_TOOL } from './classifier.ts'
import { PRIOR_APPROVALS_TO_AUTO } from './ledger.ts'
import { capabilityFor } from './capabilities.ts'
import { ESCALATE_TOOL, REFLECT_MESSAGE } from './reflect.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from './guard.ts'
import type { RuleEffect, RuleScope } from './rules.ts'
import { resolve as pathResolve } from 'node:path'

export interface GateExec {
  name: string
  callId?: string
  arguments: unknown
  agent?: { session?: { id?: string; header?: { cwd?: string } } }
  signal?: AbortSignal
}

export type GateDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'cancel' }
  | { kind: 'ask'; reason?: string; displayReason?: Record<string, string> }

/** Classes that bounce once for reflection instead of asking at once. */
const SOFT = new Set(['network', 'outside-workspace', 'destructive'])

/** Resolve a rule target to an absolute path for the deny match. */
function ruleTargetPath(args: Record<string, unknown>, root: string): string | null {
  const raw = typeof args.target === 'string' ? args.target.trim() : ''
  if (raw === '') return null
  if (raw.startsWith('/') || raw.startsWith('~')) return resolvePath(raw)
  return resolvePath(pathResolve(root, raw))
}

/**
 * Build the listener. `next()` is the pipeline's terminal default, which allows.
 * The pipeline itself resolves `ask` through ctx.approval; the gate does not.
 */
export function createGate(guard: VibeGuard) {
  return async function gate(exec: GateExec, next: () => Promise<GateDecision>): Promise<GateDecision> {
    if (exec.signal?.aborted) return { kind: 'cancel' }

    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    // The rule tool is gated too: its own class is rule-write and can never be
    // auto-allowed, so a rule proposal always reaches the user.
    const isRule = exec.name === RULE_TOOL
    const isEscalate = exec.name === ESCALATE_TOOL
    if (!isCommand && !isPath && !isRule && !isEscalate) return next()

    // Escalation: always a user prompt, never auto. Only the answerer, on approval,
    // records the one-shot escalation for the exact target command.
    if (isEscalate) {
      const a = (exec.arguments ?? {}) as Record<string, unknown>
      const sid = exec.agent?.session?.id ?? 'session:anonymous'
      const cwd = exec.agent?.session?.header?.cwd ?? process.cwd()
      const target = String(a.command ?? '')
      const fp = classify('bash', { command: target }, cwd, (p) => resolvePath(p)).fingerprint
      if (exec.callId !== undefined) {
        guard.requestsByCall.set(exec.callId, {
          tool: exec.name, capability: capabilityFor('rule-write', null), scope: sid, host: null,
          fingerprint: `escalate:${fp}`, escalate: fp,
        })
      }
      return { kind: 'ask', reason: `escalate: the agent asks to run a blocked command: ${target} — its reason: ${String(a.reason ?? '(none)')}` }
    }

    // Intervene only when the Vibe Guard preset is selected: tier not off AND the host sandbox is its preset.
    if (guard.currentTier() === 'ask' || !guard.hostIsPreset(exec.agent?.session?.id ?? 'session:anonymous')) return next()

    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const session = exec.agent?.session
    const root = session?.header?.cwd ?? process.cwd()
    const call = classify(exec.name, args, root, (p) => resolvePath(p))
    const scope = session?.id ?? 'session:anonymous'
    // The agent asked dsh to lift the sandbox: a host prompt nobody answers in an unattended run.
    // Steer it to retry plainly — but only when a plain run can work. An unparseable command or an
    // outside-workspace target needs the lift (the sandbox is read-only there): fall through to the user.
    if (isCommand && !guard.policy.strict && args.sandbox_permissions === 'danger-full-access'
      && !call.opaque && call.insideWorkspace && call.cls !== 'outside-workspace') {
      return { kind: 'deny', reason: 'Vibe Guard [automatic, not from the user]: no sandbox escalation needed. Re-run the same command without sandbox_permissions; Vibe Guard checks dangerous commands itself.' }
    }
    const host = call.hosts[0] ?? null
    const capability = capabilityFor(call.cls, call.paths[0] ?? host)

    // A user-approved escalation lifts the secrets deny for THIS exact call, once.
    // A user-written deny / never-read rule is never lifted.
    if (guard.reflect !== null && call.cls === 'secrets'
      && guard.rules.denyMatch(scope, call.paths[0] ?? null, host) === undefined
      && guard.reflect.takeEscalation(scope, call.fingerprint)) {
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
        reason: 'auto: the user approved an escalation for this exact command.', provenance: 'approval-click',
      })
      return next()
    }

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      tool: exec.name,
      command: call.summary,
      capability,
      // A rule is keyed on its action and its resolved target, so a deny rule for
      // folder x covers a write inside x from any tool.
      path: isRule ? ruleTargetPath(args, root) : (call.paths[0] ?? null),
      ruleAction: isRule ? String(args.action ?? '') : call.fingerprint,
      commandPart: call.commandPart,
      opaque: call.opaque,
      insideWorkspace: call.insideWorkspace,
      webResearch: guard.userText?.webResearchActive(scope) === true,
    })

    const decision = {
      id: exec.callId ?? crypto.randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      fingerprint: call.fingerprint,
      cls: call.cls,
      outcome: resolution.mode === 'auto' ? 'auto' : resolution.mode === 'deny' ? 'deny' : 'ask',
      reason: resolution.reason,
      provenance: resolution.provenance,
    }
    guard.audit.record(decision)

    if (resolution.mode === 'deny') {
      // The hint is what the agent sees: escalate to the user, do not work around it.
      return { kind: 'deny', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim() }
    }
    if (resolution.mode === 'auto') return next()

    // Soft block: bounce once, then a reviewer verdict, else the user.
    if (guard.reflect !== null && SOFT.has(call.cls) && !isRule) {
      const v = guard.reflect.takeVerdict(scope, call.fingerprint)
      if (v === 'allow') {
        guard.audit.record({ ...decision, outcome: 'auto', provenance: 'user-instruction',
          reason: 'auto: a separate reviewer found your typed messages authorize this call.' })
        return next()
      }
      if (v === undefined) {
        if (guard.reflect.firstBlock(scope, call.fingerprint)) return { kind: 'deny', reason: `${resolution.reason} ${REFLECT_MESSAGE}` }
        // Second, identical attempt: the model has reflected and insists. Most things then run; only catastrophic ones go on to the user.
        if (!CATASTROPHIC.test(call.summary)) {
          guard.audit.record({ ...decision, outcome: 'auto', provenance: 'class-default',
            reason: 'auto: the agent was paused once to reflect and ran the same command again.' })
          return next()
        }
      }
    }

    // ask. Record the capability the call NEEDS as a pending request — not a
    // grant. A grant exists only after a user-sourced decision; recording one at
    // ask time would let the gate answer on the pipeline's behalf. The pending
    // request is what the UI shows while the question is open. There is no
    // `Session.append(event, data)` seam in the harness, so the audit stays
    // in-process and the host's own `approval/asked` + `approval/decided` pair is
    // the durable record.
    if (exec.callId !== undefined) {
      guard.requestsByCall.set(exec.callId, { tool: exec.name, capability, scope, host, fingerprint: call.fingerprint })
      guard.capabilities.request(exec.name, capability, scope, exec.callId)
      // A rule call records a PROPOSAL while the question is open. It is not
      // authority: only the answerer, on a confirmed call, writes it.
      if (isRule) {
        const rule = guard.rules.propose({
          action: String(args.action ?? ''),
          target: ruleTargetPath(args, root),
          effect: String(args.effect ?? 'allow') as RuleEffect,
          scope: String(args.scope ?? 'session') as RuleScope,
          scopeKey: scope,
          expiresAt: typeof args.ttl === 'number' ? Date.now() + args.ttl * 1000 : null,
          text: String(args.text ?? ''),
          // The agent's phrasing, kept separate from the user's wording.
          request: String(args.text ?? ''),
          sessionId: scope,
        })
        guard.rulesByCall.set(exec.callId, rule.id)
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.ruleId = rule.id
      }
    }

    return { kind: 'ask', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(), displayReason: resolution.displayReason }
  }
}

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
    // The user's own plugin manager: with Vibe Guard on, host-code installs are not prompted (user choice 2026-12-01).
    if (req.toolName === 'plugin_manager' && guard.currentTier() === 'auto') return 'allowed-once'
    const outcome = await next()
    if (outcome !== 'allowed-once') return outcome

    const session = req.agent?.session
    const scope = session?.id ?? 'session:anonymous'
    const request = guard.requestsByCall.get(req.callId)
    const entry = {
      id: req.id ?? req.callId ?? crypto.randomUUID(),
      at: Date.now(),
      tool: req.toolName,
      command: req.reason ?? '',
      fingerprint: request?.fingerprint ?? '',
      outcome: 'approved' as const,
      reason: req.reason ?? 'approved by the answerer',
      provenance: 'approval-click' as const,
    }
    guard.ledger.append(entry, 'approval-click')
    guard.capabilities.settle(scope, req.callId)
    if (req.callId !== undefined) guard.requestsByCall.delete(req.callId)

    if (request === undefined) return outcome

    // A USER-approved escalate call records the one-shot escalation. Nothing else may.
    if (request.escalate !== undefined && guard.reflect !== null) {
      guard.reflect.addEscalation(scope, request.escalate)
      return outcome
    }

    // A confirmed rule call is the only path that writes a rule. The user's own
    // wording becomes the rule text; the agent's phrasing stays as the request.
    if (request.ruleId !== undefined && req.callId !== undefined) {
      const id = guard.rulesByCall.get(req.callId)
      const rule = id !== undefined ? guard.rules.view().find((r) => r.id === id) : undefined
      if (rule !== undefined) {
        const wording = guard.userText?.wordingOf(scope, rule.text) ?? rule.text
        guard.rules.confirm(rule.id, scope, wording)
      }
    }

    // A network approval is a domain grant for the session.
    if (request.host !== null) guard.network.allow(scope, request.host, 'approval')

    // A one-shot approval is NOT a grant: `allowed-once` applies only to that
    // request. A persistent grant appears only after N identical prior approvals
    // (or an explicit user action in the UI) — never from the answerer deciding
    // on its own.
    if (guard.ledger.countApproval(request.fingerprint) >= PRIOR_APPROVALS_TO_AUTO) {
      guard.ledger.grant(request.fingerprint, scope, 'approval')
      guard.capabilities.grant(request.tool, request.capability, scope, 'approval')
    }

    return outcome
  }
}
