import type { VibeGuard } from '../guard/index.ts'
import { semKey } from '../reflect/index.ts'
import { CALL_MAP_CAP } from '../consts.ts'
import { BENIGN, NEVER_REVIEWABLE, PM_READONLY } from './call-classes.ts'
import { userMessagesFor } from './session-messages.ts'
import { userNamed } from './user-mentions.ts'
import { userNamedProject, USER_PROJECT_CLASSES } from './user-named-project.ts'
import { CHAT_TAG, chatNote, reasonClause, secs } from './chat-notes.ts'
import { recordAllowed, recordBlocked } from './block-voice.ts'
import { noteBackstop } from './reviewer-backstop.ts'
import { classifierHead } from './classifier-head.ts'

/**
 * Parse the `plugin_manager {json}` payload embedded in an approval reason.
 * Brace-matched scan instead of a greedy /\{.*\}/: with more than one embedded
 * object or trailing text the greedy match fails to parse and silently degrades
 * to "the reviewer sees the raw reason" (review B15). null = unparseable.
 */
export function embeddedJson(reason: string): { action?: unknown; target?: unknown } | null {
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
 * Auto tier: ZERO prompts, like Claude Code auto mode. Every approval request is
 * decided here; the UI terminal is never reached. The deterministic layer already
 * judged the call; the reviewer model judges what is left; what nobody vouches
 * for is rejected outright — IN THE GUARD'S VOICE (BUG-53/BUG-55): the
 * ApprovalOutcome is a closed, reason-less union, so a bare `'rejected'` makes
 * the harness synthesize "the user rejected ..." even though the classifier
 * decided. Every refusal therefore carries the classifier-voice reason, cached
 * against the callId so the gate (escalation interception) or the post-execute
 * rewriter (self-approving tools like plugin_manager) can hand it to the agent
 * instead of the harness text.
 */
export async function decideAutoTier(guard: VibeGuard, req: any, scope: string): Promise<string> {
  const callId = req.callId
  // The gate already decided this exact call (escalation interception or a
  // pre-approved exit): reuse the decision — never a second review that could
  // contradict the first, never a second model call.
  if (callId !== undefined) {
    const prior = guard.autoDecisions.get(callId)
    if (prior !== undefined) return prior.outcome
  }
  const request = guard.requestsByCall.get(callId)
  const cmdInfo = callId !== undefined ? guard.commandByCall.get(callId) : undefined
  const reason = String(req.reason ?? '')
  const command = cmdInfo?.command ?? reason
  const fp = request?.fingerprint ?? cmdInfo?.fingerprint ?? ''
  // B2: an empty fingerprint means this call was never classified (plugin_manager,
  // or a host escalation that never produced a guard ask). Verdicts are keyed
  // (scope, fp) — letting such calls share the (scope, '') slot would leak one
  // review's verdict/reason into another's. Key unclassified calls per call:
  // nothing here is meant to be reused.
  const verdictFp = fp !== '' ? fp : `unclassified:${callId ?? crypto.randomUUID()}`

  // The host's escalation reason names the level: `escalate sandbox to <level>: <why>`.
  const escalatedTo = /^escalate sandbox to (\S+?):/.exec(reason)?.[1]
  /** Cache the decision against the callId (capped: oldest entry drops first). */
  const remember = (outcome: 'allowed-once' | 'rejected', why: string): void => {
    if (callId === undefined) return
    if (guard.autoDecisions.size >= CALL_MAP_CAP) {
      const oldest = guard.autoDecisions.keys().next()
      if (!oldest.done) guard.autoDecisions.delete(oldest.value)
    }
    guard.autoDecisions.set(callId, { outcome, reason: why })
  }
  /**
   * Refuse in the guard's voice: ONE audit row plus one cached reason the gate
   * or the post-execute rewriter hands to the agent — never the harness's
   * reason-less "the user rejected ..." text. Goes through recordBlocked, the
   * same recorder as the gate's own auto-tier block (R1: one voice).
   */
  const reject = (decider: string, head: string): string => {
    const full = reason.startsWith('escalate sandbox to')
      ? `${head} (this was a sandbox-escalation retry)` : head
    const agentReason = recordBlocked({
      guard, scope, callId, tool: String(req.toolName ?? 'unknown'), command, fingerprint: fp,
      cls: (cmdInfo?.cls ?? 'exec'), provenance: decider === 'auto-approval classifier' ? 'reviewer' : 'class-default',
      decider, head: full,
    })
    remember('rejected', agentReason)
    return 'rejected'
  }
  /**
   * Allow in the guard's voice: one audit row plus the cached decision, through
   * recordAllowed — the same recorder as the gate's own allow path (R1). Every
   * decideAutoTier decision records EXACTLY one audit row (the gate defers its
   * own row when an escalation is pending), so the log keeps the one-row-per-
   * call invariant with the FINAL outcome.
   */
  const allow = (why: string, provenance: 'class-default' | 'reviewer' = 'class-default'): string => {
    recordAllowed({
      guard, scope, callId, tool: String(req.toolName ?? 'unknown'), command, fingerprint: fp,
      cls: (cmdInfo?.cls ?? 'exec'), reason: why, provenance,
      ...(escalatedTo !== undefined ? { sandbox: escalatedTo } : {}),
    })
    remember('allowed-once', '')
    return 'allowed-once'
  }
  /** The classifier's refusal head, quoting its one-sentence reason when given. */
  const classifierHeadHere = (): string => classifierHead(guard, scope, verdictFp)

  // The host's plugin_manager escalates on EVERY action (packages/boot/
  // plugin-manager/src/tools.ts), even a read-only list. Read-only actions are
  // free; mutating actions are free when the user's own messages name them (the
  // tool spec requires explicit consent for installs); everything else goes to
  // the reviewer below. The request carries no arguments — only the reason,
  // which embeds `plugin_manager {json}` — so the action is parsed out of it.
  if (req.toolName === 'plugin_manager') {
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
        reason: reason.slice(0, 500), tool: req.toolName,
      })
    }
    if (PM_READONLY.has(action)) return allow('auto: read-only plugin-manager action — free with the guard on.')
    const asked = guard.userText?.recent(scope, 5) ?? []
    // A mention counts only when the user did NOT negate it: "do NOT install
    // dsh-foo" must not read as authorization for `install_bundle dsh-foo`.
    const named = (target !== '' && userNamed(asked, target))
      || (action !== '' && userNamed(asked, action))
    if (named) return allow('auto: the user named this plugin action in their own messages.')
  }

  // User-named project fast-path (2026-12-28): the same rule the gate runs
  // before the call ever reaches the auto tier, applied here for the escalation
  // retry (the gate's fast-path only runs on a fresh call). Reads/writes inside
  // a project the user's own messages name are never blocked.
  if (cmdInfo !== undefined && USER_PROJECT_CLASSES.has(cmdInfo.cls) && cmdInfo.opaque !== true
    && userNamedProject(guard, scope, cmdInfo.paths ?? [])) {
    return allow('auto: the user named this project in their own messages — reads/writes inside it are never blocked.')
  }

  // The deterministic floor (BUG-54): only the never-reviewable classes are
  // blocked without consulting the reviewer. Catastrophic commands are NOT a
  // hard block any more — they go to the LLM, which judges them like everything
  // else. A user deny rule (checked above) still wins.
  if (cmdInfo !== undefined && NEVER_REVIEWABLE.has(cmdInfo.cls)) {
    return reject('deterministic policy', `the deterministic policy refused it (a ${cmdInfo.cls} call is never reviewable)`)
  }
  // The deterministic layer already judged this call safe (e.g. a read-only
  // command whose sandbox escalation is a formality): let it through. NOT for an
  // opaque call — unparseable is not "judged safe" (BUG-67); the reviewer decides.
  if (cmdInfo !== undefined && BENIGN.has(cmdInfo.cls) && cmdInfo.opaque !== true) return allow('auto: the deterministic layer judged this class safe; the escalation is a formality.')
  // Scope note (2026-12-28): the configured classes knob no longer blocks
  // calls outside it here — the reviewer judges them too ("call them more often").
  // Fail-closed still holds where it matters: reviewer off / unavailable /
  // sampled-out / rule-write (NEVER_REVIEWABLE above) all still block, in the
  // deterministic voice, further down.

  // The gate already reviewed this exact call — or this target in another form —
  // and stored `ask`: block without paying for a second review.
  const sem = cmdInfo !== undefined ? semKey(cmdInfo.cls, cmdInfo.paths, cmdInfo.opaque) : null
  if (fp !== '' && guard.reflect?.adoptRefusal(scope, fp, sem) === true) {
    guard.emit('review-cached', scope, { cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? '') })
  }
  if (fp !== '' && guard.reflect !== null && guard.reflect.peekVerdict(scope, fp) === 'ask') {
    return reject('auto-approval classifier', classifierHeadHere())
  }

  // Backstop: reviewer disabled, route broken, or the frequency knob sampled
  // this call out — block outright. There is no prompt to fall back to in the
  // auto tier. (The cap check moved out of here into the reservation below:
  // `autoReviewAllowed` at check time was a TOCTOU — issue 4.)
  if (guard.autoReview === null || guard.autoReview.enabled !== true
    || guard.reflect === null
    || !guard.reflect.shouldReview()) {
    // MED-5: a plain sample-out is NOT "no reviewer available" — it is a
    // frequency decision. Name it, and log it like the main gate does.
    const backstop = guard.autoReview?.enabled === true ? guard.reflect?.unavailableReason(scope) ?? null : null
    if (backstop !== null) {
      guard.emit('review-cap', scope, { reason: backstop })
      return reject('deterministic policy', `the auto-approval classifier is off for this session (${backstop}), so this flagged call could not be reviewed`)
    }
    if (guard.autoReview?.enabled === true && guard.reflect !== null) {
      guard.emit('review-sampled-out', scope, {
        reason: guard.reflect.unavailableReason(scope, true),
        cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: String(command ?? ''),
      })
      return reject('auto-approval classifier', `the auto-approval classifier skipped this call (${guard.reflect.unavailableReason(scope, true)}), so this flagged call was not reviewed`)
    }
    return reject('deterministic policy', 'the deterministic policy refused it (no reviewer is available, so the auto tier cannot clear this call)')
  }

  // Reserve the slot HERE, synchronously, before the await (issue 4) — the cap
  // is a check-time budget, so concurrent escalations cannot overshoot it.
  if (!guard.reflect.reserve(scope)) {
    const off = guard.reflect.unavailableReason(scope)
    guard.emit('review-cap', scope, { reason: off })
    return reject('deterministic policy', `the auto-approval classifier is off for this session (${off ?? 'no reviewer is available'}), so this flagged call could not be reviewed`)
  }

  // The reviewer decides. It sees ONLY the user's typed messages and this bare
  // call — never the agent's prose or tool outputs (reasoning-blind: measured
  // to degrade judgment). The agent's justification travels only as an untrusted
  // label inside the flagged reason.
  let verdict
  const rvT0 = performance.now()
  const ownsExec = !guard.execByScope.has(scope)
  if (ownsExec) guard.execByScope.set(scope, { agent: req.agent })
  let usage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
  try {
    verdict = await guard.reflect.justify({
      scope,
      ...(req.callId !== undefined ? { callId: req.callId } : {}),
      command,
      cls: cmdInfo?.cls ?? 'exec',
      reason: `flagged by the safety layer: ${reason}`,
      // Subagent sessions have no user messages of their own; the reviewer
      // follows the parent chain instead (2026-12-17).
      ...userMessagesFor(guard, scope, req.agent?.session),
      // B8: carry this call's agent so the reviewer reads its own session
      // header instead of a shared slot a concurrent call could swap.
      exec: { agent: req.agent },
    }, verdictFp, req.signal, (u) => { usage = u }, true)
  } finally {
    if (ownsExec) guard.execByScope.delete(scope)
  }
  guard.emit('reviewer-verdict', scope, {
    verdict: String(verdict), latencyMs: Math.round(performance.now() - rvT0),
    cls: cmdInfo?.cls ?? 'exec', fingerprint: fp, command: command,
    failed: guard.reflect.peekFailure(scope, verdictFp),
    tokens: usage,
  })

  noteBackstop(guard, scope)
  if (fp !== '') guard.reflect.mirrorRefusal(scope, fp, sem)
  if (verdict === 'allow') {
    // Audit-only: a reviewer allow is NEVER a ledger grant and NEVER writes a
    // rule or escalation. The ledger stays user-sourced. allow() records the
    // single audit row with the reviewer provenance.
    chatNote(guard, callId, `${CHAT_TAG} reviewer allowed this flagged call (${cmdInfo?.cls ?? 'exec'}) in ${secs(performance.now() - rvT0)}${reasonClause(guard.reflect.peekReason(scope, verdictFp))}`, false)
    return allow('auto: the approval reviewer allowed it — the auto tier never prompts.', 'reviewer')
  }
  // `ask` or any failure: refused in the classifier's voice — the agent hears
  // WHY from the model that decided, and never blames the user (BUG-53/BUG-55).
  return reject('auto-approval classifier', classifierHeadHere())
}
