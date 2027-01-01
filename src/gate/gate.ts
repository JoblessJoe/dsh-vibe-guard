import { classify, resolvePath, RULE_TOOL, RULESHEET_TOOL } from '../classifier.ts'
import { capabilityFor } from '../capabilities.ts'
import { ESCALATE_TOOL, semKey } from '../reflect.ts'
import { COMMAND_TOOLS, PATH_TOOLS, type VibeGuard } from '../guard.ts'
import type { RuleEffect, RuleScope } from '../rules.ts'
import { projectKeyOf } from '../rules.ts'
import { CALL_MAP_CAP, setCapped } from '../consts.ts'
import type { GateDecision, GateExec } from './gate-types.ts'
import { SOFT } from './call-classes.ts'
import { userMessagesFor } from './session-messages.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from './user-named-project.ts'
import { CHAT_TAG, chatNote, chatNoteAppend, inertLine, reasonClause, secs } from './chat-notes.ts'
import { classifierDenyReason, recordAllowed, recordBlocked } from './block-voice.ts'
import { noteBackstop } from './reviewer-backstop.ts'
import { ruleTargetPath } from './rule-target.ts'
import { aliasTool } from './tool-alias.ts'
import { classifierHead } from './classifier-head.ts'
import { decideAutoTier } from './auto-tier.ts'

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

    // Escalation: always a user prompt, never auto. Only the answerer, on approval,
    // records the one-shot escalation for the exact target command.
    // This branch runs BEFORE the hostIsPreset check below on purpose: an
    // escalation is a request to the USER, and the user's prompt must not be
    // swallowed just because this session's sandbox is not the Vibe Guard preset.
    if (isEscalate) {
      const a = (exec.arguments ?? {}) as Record<string, unknown>
      const sid = exec.agent?.session?.id ?? 'session:anonymous'
      const cwd = exec.agent?.session?.header?.cwd ?? process.cwd()
      const target = String(a.command ?? '')
      // LOW-12: record the target's REAL class (the classifier computed it), not
      // a hardcoded 'destructive' — an escalate target that classifies as, say,
      // network or secrets must keep its class in the audit row.
      const call = classify('bash', { command: target }, cwd, (p) => resolvePath(p))
      if (exec.callId !== undefined) {
        guard.commandByCall.set(exec.callId, { command: target, cls: call.cls, scope: sid, fingerprint: call.fingerprint, paths: call.paths, root: cwd })
        guard.requestsByCall.set(exec.callId, {
          tool: exec.name, capability: capabilityFor('rule-write', null), scope: sid, host: null,
          fingerprint: `escalate:${call.fingerprint}`, escalate: call.fingerprint,
        })
      }
      const reason = `escalate: the agent asks to run a blocked command: ${target} — its reason: ${String(a.reason ?? '(none)')}`
      // R25: the decision log shows the agent's ask, not only the later ask-outcome event.
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: sid, tool: exec.name, command: target,
        fingerprint: `escalate:${call.fingerprint}`, cls: call.cls, outcome: 'ask', reason, provenance: 'class-default',
      })
      return { kind: 'ask', reason }
    }

    // Intervene only when the Vibe Guard preset is selected: tier not off AND the host sandbox is its preset.
    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const session = exec.agent?.session
    const scope = session?.id ?? 'session:anonymous'
    if (!guard.hostIsPreset(scope)) {
      // The guard is inert here — say so ONCE per session instead of letting the
      // user assume they are guarded (T22).
      if (!guard.inertNoted.has(scope)) {
        guard.inertNoted.add(scope)
        guard.emit('guard-inert', scope, { reason: 'host sandbox is not workspace-write', tool: exec.name },
          `${CHAT_TAG} not guarding this session: its sandbox is not workspace-write, so Vibe Guard stands down.`)
      }
      // R14: standing down is not going silent — one cheap row per call (tool + what it was asked to do).
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: String(args.command ?? args.file_path ?? args.path ?? '').slice(0, 2000), fingerprint: '', cls: 'unclassified',
        outcome: 'auto', reason: 'auto: not classified — this session\'s sandbox is not the Vibe Guard preset, so the guard stood down.', provenance: 'guard-inert',
      })
      return next()
    }
    const root = session?.header?.cwd ?? process.cwd()
    const t0 = performance.now()
    const call = classify(exec.name, args, root, (p) => resolvePath(p))
    const host = call.hosts[0] ?? null
    const capability = capabilityFor(call.cls, call.paths[0] ?? host)
    // `scope: 'project'` rules key on the workspace root, so they apply across
    // every session opened in this checkout.
    const project = projectKeyOf(root)

    // Every classified call remembers its raw command + class, so the answerer can
    // review host-side sandbox escalations that never produced a vibe-guard ask.
    // Capped: a long session drops the oldest entries instead of growing forever.
    if (exec.callId !== undefined) {
      guard.commandByCall.set(exec.callId, {
        command: isCommand ? String(args.command ?? '') : call.summary,
        cls: call.cls, scope, fingerprint: call.fingerprint, paths: call.paths, root, opaque: call.opaque,
      })
      if (guard.commandByCall.size >= CALL_MAP_CAP) {
        const oldest = guard.commandByCall.keys().next()
        if (!oldest.done) guard.commandByCall.delete(oldest.value)
      }
    }

    // A sandbox-escalation retry in the auto tier is decided HERE, in the
    // guard's voice (BUG-55). If the gate let the call through, the tool body
    // would ask the approval channel, the answerer's auto-tier decision would
    // come back as the reason-less `'rejected'`, and the harness would
    // synthesize "the user rejected escalating this command ..." — text the
    // agent reads as a human refusal although the classifier decided. Blocking
    // at the gate keeps the decider named and never reaches that synthesis.
    const wantsEscalation = guard.currentTier(scope) === 'auto'
      && (isCommand || isPath)
      && typeof args.sandbox_permissions === 'string' && (args.sandbox_permissions as string).length > 0
    // Recorded on every decision row of this call and named in the chat (B1/T7).
    const sandbox = wantsEscalation ? String(args.sandbox_permissions) : undefined
    const sandboxField = sandbox !== undefined ? { sandbox } : {}
    const sandboxLine = `${CHAT_TAG} this call ran with the sandbox raised to ${sandbox}${String(args.justification ?? '') !== '' ? ` (reason given: "${inertLine(String(args.justification).slice(0, 160))}")` : ''}.`
    /**
     * The `next()` exit for a call that may carry a sandbox escalation.
     * `preApproved` is for the exits where the call is already cleared — the
     * reviewer just allowed this exact command at the gate, a memory write
     * (BUG-35: never blocked), or a user-approved secrets escalation: the
     * escalation rides that decision instead of paying for a second review
     * that could contradict it. Otherwise the auto-tier decision runs here,
     * and a refusal becomes the gate's own deny in the classifier voice.
     */
    const allowOrBlockEscalation = async (preApproved = false): Promise<GateDecision> => {
      if (!wantsEscalation) return next()
      const callId = exec.callId
      const escDetail = { tool: exec.name, permissions: String(args.sandbox_permissions), justification: String(args.justification ?? ''), command: String(args.command ?? '') }
      if (preApproved) {
        guard.emit('sandbox-escalation', scope, { ...escDetail, outcome: 'allowed', via: 'pre-approved exit' })
        if (callId !== undefined) {
          if (guard.autoDecisions.size >= CALL_MAP_CAP) {
            const oldest = guard.autoDecisions.keys().next()
            if (!oldest.done) guard.autoDecisions.delete(oldest.value)
          }
          guard.autoDecisions.set(callId, { outcome: 'allowed-once', reason: '' })
        }
        chatNoteAppend(guard, callId, sandboxLine)
        return next()
      }
      const outcome = await decideAutoTier(guard, {
        toolName: exec.name,
        ...callId !== undefined ? { callId } : {},
        reason: `escalate sandbox to ${String(args.sandbox_permissions)}: ${String(args.justification ?? '(none)')}`,
        agent: exec.agent,
        ...exec.signal !== undefined ? { signal: exec.signal } : {},
      }, scope)
      guard.emit('sandbox-escalation', scope, { ...escDetail, outcome: outcome === 'allowed-once' ? 'allowed' : 'refused' })
      if (outcome === 'allowed-once') { chatNoteAppend(guard, callId, sandboxLine); return next() }
      // decideAutoTier recorded the audit row and cached the classifier-voice
      // reason; hand it to the pipeline as the gate's own deny and consume the
      // cache so the post-execute rewriter does not restate it.
      const cached = callId !== undefined ? guard.autoDecisions.get(callId) : undefined
      if (callId !== undefined) guard.autoDecisions.delete(callId)
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      return { kind: 'deny', reason: cached?.reason ?? classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it') }
    }

    // Memory writes are never blocked (BUG-35). Every resolved path lives in the
    // agent's own memory, so this passes BEFORE the class table, the deny rules
    // and the secrets tier: the guard is the wrong layer to lose knowledge at.
    // Destructive and network calls touching memory keep their gating — the
    // guarantee is about writing and reading memory, not deleting or fetching.
    // A confirmed user deny rule still wins over the memory bypass (the docs call deny
    // rules the one hard wall): a rule written against a memory path is the user's choice.
    if (guard.isMemoryWriteRescan(call, Date.now(), root) && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined) {
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
        reason: "auto: memory write — the agent's own memory files are never blocked.",
        provenance: 'class-default', ...sandboxField,
        latencyMs: performance.now() - t0,
      })
      return allowOrBlockEscalation(true)
    }

    // A user-approved escalation lifts a secrets call for THIS exact call, once.
    // A user-written deny / never-read rule is never lifted. Every host of the
    // call is checked against the deny rules (BUG-57).
    if (guard.reflect !== null && call.cls === 'secrets'
      && guard.rules.denyMatch(scope, call.paths, call.hosts, project) === undefined
      && guard.reflect.takeEscalation(scope, call.fingerprint)) {
      guard.audit.record({
        id: exec.callId ?? crypto.randomUUID(), at: Date.now(), session: scope, tool: exec.name,
        command: call.summary, fingerprint: call.fingerprint, cls: call.cls, outcome: 'auto',
        reason: 'auto: the user approved an escalation for this exact command.', provenance: 'approval-click', ...sandboxField,
        latencyMs: performance.now() - t0,
      })
      // A secrets read is never chat-silent, even when the user approved it.
      chatNote(guard, exec.callId, `${CHAT_TAG} allowed a secrets-class call (${inertLine(call.summary.slice(0, 120))}): you approved an escalation for this exact command.`, false)
      return allowOrBlockEscalation(true)
    }

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      // BUG-57: the allowlist check runs over EVERY host of a compound command.
      hosts: call.hosts,
      tool: exec.name,
      command: call.summary,
      capability,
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

    // Guard off (ask tier): the host's own rules decide everything — EXCEPT the
    // three things that are never lifted: the secrets review, the rule-write
    // confirmation, and a user deny rule. A deny rule is permanent across tier
    // changes (policy.ts: "nothing, including a later allow rule or a tier
    // change, lifts it") — the old stand-down overwrote policy `deny` to `auto`
    // and silently allowed `rm -rf <denied-path>` at the ask tier (BUG-59).
    // (The gate used to stand down completely here, which also left
    // `cat ~/.ssh/id_rsa` to the host sandbox — and workspace-write does not block
    // reads outside the workspace.)
    let mode = resolution.mode
    let reason = resolution.reason
    if (guard.currentTier(scope) === 'ask' && call.cls !== 'secrets' && call.cls !== 'rule-write' && !isRule && mode !== 'deny') {
      mode = 'auto'
      reason = "auto: Vibe Guard is off — the host's own rules decide. Only the secrets review, rule writes and user deny rules keep their guard."
    }

    // User-named project fast-path (2026-12-28): "pls change the code in
    // project X" — when the user's own recent messages name the target project,
    // reads and writes inside it are never blocked or flagged, whatever class
    // the call carries. The user's typed request is the authority (same
    // principle as the plugin_manager fast-path). A deny rule (user deny, or
    // any rule that resolved to mode deny) still wins: this check runs AFTER
    // policy resolution and refuses to touch a deny verdict. Destructive,
    // secrets and rule-write keep their own gating and are NOT covered.
    if (mode === 'ask' && USER_PROJECT_CLASSES.has(call.cls) && call.opaque !== true
      && userNamedProject(guard, scope, call.paths)) {
      mode = 'auto'
      resolution.provenance = 'user-instruction'
      reason = `auto: the user named this project in their own messages — reads/writes inside it are never blocked.`
      // Visible, not silent: this skips review, so the chat says which path rode it.
      chatNote(guard, exec.callId, `${CHAT_TAG} allowed without review: you named this project in your messages (${inertLine(call.paths[0] ?? call.summary)}).`, false)
    }

    const decision = {
      id: exec.callId ?? crypto.randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      fingerprint: call.fingerprint,
      cls: call.cls,
      outcome: mode === 'auto' ? 'auto' : mode === 'deny' ? 'deny' : 'ask',
      reason,
      provenance: resolution.provenance,
      ...sandboxField,
      latencyMs: performance.now() - t0,
    }
    // The audit row is recorded ONCE per call, at the terminal point, with the
    // FINAL outcome (policy deny/auto, reviewer allow, auto-tier conversion deny,
    // or a genuine ask). Recording here would double-count every call that the
    // reviewer or the auto-tier conversion later re-decides.
    if (mode === 'deny') {
      guard.audit.record(decision)
      // The call is dead: drop its per-call bookkeeping so the capped maps do
      // not accumulate entries for commands that will never run (review B14).
      if (exec.callId !== undefined) {
        guard.requestsByCall.delete(exec.callId)
        guard.commandByCall.delete(exec.callId)
        guard.rulesByCall.delete(exec.callId)
      }
      // The hint is what the agent sees: escalate to the user, do not work around it.
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      return { kind: 'deny', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim() }
    }
    if (mode === 'auto') {
      // With a pending escalation the FINAL outcome is not yet known — the
      // escalation decision (decideAutoTier) records the single audit row.
      if (!wantsEscalation) guard.audit.record(decision)
      return allowOrBlockEscalation()
    }

    // Soft block: a reviewer verdict may allow it, else the user is asked. No bounce.
    // Peek, don't consume: an `ask` verdict must survive for the dedupe check below
    // (a retry of the same command must not pay for a second review).
    const sem = semKey(call.cls, call.paths, call.opaque)
    if (guard.reflect !== null && !isRule && guard.reflect.adoptRefusal(scope, call.fingerprint, sem)) {
      guard.emit('review-cached', scope, { cls: call.cls, fingerprint: call.fingerprint, command: call.summary })
    }
    if (guard.reflect !== null && SOFT.has(call.cls) && !isRule) {
      const v = guard.reflect.peekVerdict(scope, call.fingerprint)
      if (v === 'allow') {
        // Read the reason BEFORE takeVerdict consumes the stored verdict.
        const rReason = guard.reflect.peekReason(scope, call.fingerprint)
        guard.reflect.takeVerdict(scope, call.fingerprint)
        guard.audit.record({ ...decision, outcome: 'auto', provenance: 'reviewer',
          reason: "auto: a separate reviewer (cached verdict) found your typed messages authorize this call." })
        chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) — the reviewer's stored verdict for this exact command applies${reasonClause(rReason)}`, false)
        return allowOrBlockEscalation(true)
      }
      // A stored `ask` verdict falls through to the single auto-tier conversion
      // below, which blocks it in the classifier's voice (BUG-53).
    }

    // Auto-approval: consult the reviewer model HERE, at block time — no agent tool
    // round trip. Permissive by default: it traces the user's task, checks this call
    // fits that scope, and allows unless it contradicts the user or is destructive
    // beyond recovery. `allow` runs this call once (audit provenance `reviewer`,
    // never a ledger grant); anything else falls through to the block below, which
    // the auto tier resolves in the guard's voice. Catastrophic commands are NOT a
    // hard block (BUG-54): they reach the reviewer too — only a user deny rule and
    // rule-writes stay unreviewable. Neither does UNPARSEABILITY (BUG-67): a call
    // the deterministic parser cannot read is not evidence of danger either, so an
    // opaque command reaches the reviewer at ANY class — the model can read the
    // command text even when the parser cannot.
    const commandText = isCommand ? String(args.command ?? '') : call.summary
    // MED-5: the frequency knob is rolled ONCE per call, here (after the dedupe
    // peek — a deduped retry must not roll), and the same roll shapes the story
    // the auto-tier deny block below tells.
    let sampledOut = false
    // peekVerdict runs BEFORE the reservation: a deduped retry must never spend
    // a slot (issue 4). Scope note (2026-12-28): when the reviewer is ON it
    // sees EVERY flagged call, not just the configured classes — "call them more
    // often; they make better project-scoped decisions than hard-coded rules".
    // The classes knob still shapes the deterministic tier (auto/ask/deny); the
    // backstops below still fail closed when the reviewer is off or unavailable.
    if (guard.autoReview?.enabled === true && guard.reflect !== null && !isRule
      && guard.reflect.peekVerdict(scope, call.fingerprint) === undefined) {
      if (!guard.reflect.shouldReview()) {
        // MED-5: a session backstop (cap / failure streak) wins the story; a
        // plain sample-out gets its own reason and a telemetry row instead of
        // falling through to the generic "deterministic policy refused it".
        const backstop = guard.reflect.unavailableReason(scope)
        if (backstop !== null) {
          guard.emit('review-cap', scope, { reason: backstop })
        } else {
          guard.emit('review-sampled-out', scope, {
            reason: guard.reflect.unavailableReason(scope, true),
            cls: call.cls, fingerprint: call.fingerprint, command: commandText,
          })
          sampledOut = true
        }
      } else {
        // Reserve the slot HERE, synchronously, before the await (issue 4): the old
        // autoReviewAllowed gate moved the cap counter only when a review COMPLETED,
        // so N calls passing the check before the first finished all ran (telemetry:
        // 64/52/50 reviews against a cap of 50). A tripped cap falls through to the
        // auto-tier deny block below, which names the reason in the agent's text.
        if (!guard.reflect.reserve(scope)) {
          guard.emit('review-cap', scope, { reason: guard.reflect.unavailableReason(scope) })
        } else {
        // Ownership-based: a parallel call in the same session must not have the
        // in-flight exec replaced under this review (and the delete must not drop
        // the other call's entry).
        const ownsExec = !guard.execByScope.has(scope)
        if (ownsExec) guard.execByScope.set(scope, exec)
        const rvT0 = performance.now()
        // Usage travels through the callback, not a shared field: two concurrent
        // reviews would otherwise attribute each other's tokens.
        let usage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
        try {
          const v = await guard.reflect.justify({
            scope,
            ...(exec.callId !== undefined ? { callId: exec.callId } : {}),
            command: commandText,
            cls: call.cls,
            reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(),
            // Subagent sessions have no user messages of their own; the reviewer
            // follows the parent chain instead (2026-12-17).
            ...userMessagesFor(guard, scope, session),
            // B8: carry THIS call's exec so the reviewer reads its own session
            // header, not a shared scope slot a concurrent call could swap.
            exec,
          }, call.fingerprint, exec.signal, (u) => { usage = u }, true)
          guard.emit('reviewer-verdict', scope, {
            verdict: v, latencyMs: Math.round(performance.now() - rvT0),
            cls: call.cls, fingerprint: call.fingerprint, command: commandText,
            failed: guard.reflect.peekFailure(scope, call.fingerprint),
            tokens: usage,
          })
          noteBackstop(guard, scope)
          guard.reflect.mirrorRefusal(scope, call.fingerprint, sem)
          if (v === 'allow') {
            recordAllowed({
              guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
              fingerprint: call.fingerprint, cls: call.cls, provenance: 'reviewer', latencyMs: decision.latencyMs, ...sandboxField,
              reason: "auto: the approval reviewer found this call serves the user's task within its scope.",
            })
            chatNote(guard, exec.callId, `${CHAT_TAG} reviewer allowed this flagged call (${call.cls}) in ${secs(performance.now() - rvT0)}${reasonClause(guard.reflect.peekReason(scope, call.fingerprint))}`, false)
            return allowOrBlockEscalation(true)
          }
          // An `ask` verdict is stored by justify() with a TTL: a retry of the same
          // command reuses it via takeVerdict above instead of paying for a second review.
        } finally {
          if (ownsExec) guard.execByScope.delete(scope)
        }
        }
      }
    }

    // At the auto tier the guard never hands a decision to a user who cannot see
    // it: every call that would ask is blocked HERE, in the guard's own voice, so
    // the agent is never told "the user rejected" when the user never saw anything
    // (BUG-53). This covers the reviewer's `ask` verdict, the deterministic policy
    // (catastrophic floor, opaque commands, out-of-scope classes, review disabled),
    // and any stored verdict. Rule confirmations are exempt — those genuinely reach
    // the user — and explicit escalations already returned above. The reason names
    // the decider and, when the reviewer gave one, quotes its sentence.
    if (guard.currentTier(scope) === 'auto' && !isRule) {
      // R2: the policy carries its own agent-facing wording — the gate never
      // rewrites policy strings. At the ask tier `reason` is untouched, so
      // this only differs where the policy supplied an `agentReason`.
      const autoReason = resolution.agentReason ?? resolution.reason
      const reviewed = guard.reflect !== null && (guard.reflect.peekVerdict(scope, call.fingerprint) !== undefined
        || guard.reflect.peekFailure(scope, call.fingerprint) !== null)
      const off = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope, sampledOut) ?? null : null
      const head = reviewed
        ? classifierHead(guard, scope, call.fingerprint)
        : off !== null
          ? sampledOut
            ? `the auto-approval classifier skipped this call (${off}), so this flagged call was not reviewed (${autoReason})`
            : `the auto-approval classifier is off for this session (${off}), so this flagged call could not be reviewed (${autoReason})`
          : `the deterministic policy refused it (${autoReason})`
      const decider = reviewed || sampledOut ? 'auto-approval classifier' : 'deterministic policy'
      const denyReason = recordBlocked({
        guard, scope, callId: exec.callId, tool: exec.name, command: call.summary,
        fingerprint: call.fingerprint, cls: call.cls,
        provenance: reviewed ? 'reviewer' : 'class-default', latencyMs: decision.latencyMs,
        decider, head,
      })
      chatNote(guard, exec.callId, `${CHAT_TAG} blocked`, true)
      // MED-5: a sampled-out skip is the classifier's own frequency decision,
      // not a deterministic refusal — name the decider accordingly.
      return { kind: 'deny', reason: denyReason }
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
      if (guard.requestsByCall.size >= CALL_MAP_CAP) {
        const oldest = guard.requestsByCall.keys().next()
        if (!oldest.done) guard.requestsByCall.delete(oldest.value)
      }
      guard.capabilities.request(exec.name, capability, scope, exec.callId)
      // A rule call records a PROPOSAL while the question is open. It is not
      // authority: only the answerer, on a confirmed call, writes it.
      if (exec.name === RULE_TOOL) {
        const ruleScope = String(args.scope ?? 'session') as RuleScope
        const rule = guard.rules.propose({
          action: String(args.action ?? ''),
          target: ruleTargetPath(args, root),
          effect: String(args.effect ?? 'allow') as RuleEffect,
          scope: ruleScope,
          // A project rule keys on the workspace root so it applies across the
          // sessions of this checkout; a session rule keys on the session.
          scopeKey: ruleScope === 'project' ? project : scope,
          expiresAt: typeof args.ttl === 'number' ? Date.now() + args.ttl * 1000 : null,
          text: String(args.text ?? ''),
          // The agent's phrasing, kept separate from the user's wording.
          request: String(args.text ?? ''),
          sessionId: scope,
        })
        guard.rulesByCall.set(exec.callId, rule.id)
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.ruleId = rule.id
      }
      // A rulesheet call records its proposed sections the same way: no authority
      // until the answerer confirms. Sections are capped where they are read.
      if (exec.name === RULESHEET_TOOL) {
        const arr = (v: unknown): string[] => Array.isArray(v)
          ? v.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim())
          : []
        guard.rulesheetProposalsByCall.set(exec.callId, {
          allow: arr(args.allow),
          deny: arr(args.deny),
          environment: arr(args.environment),
        })
        // Flag the request: a rulesheet write is a user-confirmation flow at
        // EVERY tier (rule-write is never auto-decided), like a rule proposal.
        if (guard.requestsByCall.get(exec.callId) !== undefined) guard.requestsByCall.get(exec.callId)!.rulesheet = true
      }
    }

    guard.audit.record(decision)
    return { kind: 'ask', reason: `${resolution.reason} ${resolution.hint ?? ''}`.trim(), displayReason: resolution.displayReason }
  }
}
