/**
 * BUG-55 voice regressions: every auto-tier refusal the plugin produces must
 * name the decider (the auto-approval classifier model / the deterministic
 * policy) and state that the user never saw the call — never the harness's
 * reason-less "the user rejected ..." text, which the agent reads as a human
 * refusal.
 *
 * The ApprovalOutcome union is closed and reason-less: a bare `'rejected'`
 * makes the harness synthesize "the user rejected tool X" (pipeline.ts) or
 * "the user rejected escalating this command ..." (escalation.ts). The fix
 * has two legs:
 *   1. the GATE intercepts sandbox-escalation retries in the auto tier and
 *      decides them itself, so the approval channel is never reached for a
 *      call the classifier will refuse;
 *   2. every decideAutoTier refusal carries a classifier-voice reason, cached
 *      against the callId, which the gate (leg 1) or the post-execute
 *      rewriter (self-approving tools like plugin_manager) hands to the agent.
 *
 * Run: node --import tsx --test tests/voice.spec.ts
 */
import { STRICT_TABLE, DEFAULT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { ToolExecutionPipeline } = await import((process.env.DSH_SRC ?? '') + '/packages/core/tools/lib/pipeline.js')
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createAnswerer, createDenialRewriter, decideAutoTier } from '../src/gate/index.ts'
import { Reflector, type ReviewInput, type Verdict } from '../src/reflect/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive', 'exec', 'secrets']
const session = { id: 's1', header: { cwd: WORKSPACE } }

function core(table = STRICT_TABLE, reviewer?: (input: ReviewInput) => Promise<Verdict>) {
  const g = new VibeGuard(table, null, new UserTextTracker())
  if (reviewer !== undefined) {
    g.reflect = new Reflector(reviewer)
    g.autoReview = { enabled: true, classes: new Set(CLASSES) }
  }
  return g
}

const textOf = (result: any) => result.content?.map((c: any) => c.text).join(' ') ?? ''

// ---------------------------------------------------------------------------
// decideAutoTier: the refusal reason and its cache
// ---------------------------------------------------------------------------

test('a refused auto-tier decision carries the classifier voice, never "the user rejected"', async () => {
  const g = core(STRICT_TABLE, async () => ({ v: 'ask', reason: 'it was not what the user asked for' }))
  g.commandByCall.set('c1', { command: 'rm -rf /tmp/x', cls: 'destructive', scope: 's1', fingerprint: 'fp1' })
  const outcome = await decideAutoTier(g, { toolName: 'bash', callId: 'c1', reason: 'flagged', agent: { session } }, 's1')
  assert.equal(outcome, 'rejected')
  const cached = g.autoDecisions.get('c1')
  assert.ok(cached !== undefined, 'the refusal is cached against the callId')
  assert.match(cached.reason, /Blocked by Vibe Guard/)
  assert.match(cached.reason, /NOT by the user/)
  assert.match(cached.reason, /auto-approval classifier/, 'the decider is named as the classifier model')
  assert.match(cached.reason, /it was not what the user asked for/, 'the classifier reason is quoted')
  assert.doesNotMatch(cached.reason, /the user rejected/, 'no harness-style user-rejection text')
  assert.equal(g.audit.view('s1')[0].outcome, 'deny')
  assert.equal(g.audit.view('s1')[0].provenance, 'reviewer')
})

test('a second decision for the same callId reuses the cached outcome — no second review', async () => {
  let calls = 0
  const g = core(STRICT_TABLE, async () => { calls++; return 'ask' as Verdict })
  g.commandByCall.set('c1', { command: 'rm -rf /tmp/x', cls: 'destructive', scope: 's1', fingerprint: 'fp1' })
  const req = { toolName: 'bash', callId: 'c1', reason: 'flagged', agent: { session } }
  await decideAutoTier(g, req, 's1')
  await decideAutoTier(g, req, 's1')
  assert.equal(calls, 1, 'the cached decision is reused instead of re-reviewing')
})

test('the post-execute rewriter replaces the harness "user rejected" text, once', async () => {
  const g = core(STRICT_TABLE, async () => ({ v: 'ask', reason: 'out of scope' }))
  g.commandByCall.set('c1', { command: 'rm -rf /tmp/x', cls: 'destructive', scope: 's1', fingerprint: 'fp1' })
  await decideAutoTier(g, { toolName: 'bash', callId: 'c1', reason: 'flagged', agent: { session } }, 's1')
  const rewriter = createDenialRewriter(g)
  const harnessResult = { isError: true, content: [{ type: 'text', text: 'the user rejected tool "bash"' }] }
  const out = await rewriter({ callId: 'c1' }, harnessResult, async () => ({ kind: 'accept' }))
  assert.equal(out.kind, 'block')
  const text = out.feedback.map((b: any) => b.text).join(' ')
  assert.match(text, /Blocked by Vibe Guard/)
  assert.match(text, /NOT by the user/)
  assert.doesNotMatch(text, /the user rejected/)
  assert.equal(g.autoDecisions.has('c1'), false, 'the entry is consumed once')
  // Without a cached decision the result passes through untouched.
  const pass = await rewriter({ callId: 'c1' }, harnessResult, async () => ({ kind: 'accept' }))
  assert.equal(pass.kind, 'accept')
})

test('R5: an evicted rejection still speaks in the guard voice, never "the user rejected"', async () => {
  // LOW-10: autoDecisions/chatNotes are capped (500, oldest drops), so under
  // load a rejected call's entry can be evicted BEFORE post-execute. The
  // rewriter must then fall back to the guard voice (denialReasons, written by
  // recordBlocked) instead of passing the harness's synthesized text through.
  const g = core(STRICT_TABLE, async () => ({ v: 'ask', reason: 'out of scope' }))
  g.commandByCall.set('c1', { command: 'rm -rf /tmp/x', cls: 'destructive', scope: 's1', fingerprint: 'fp1' })
  await decideAutoTier(g, { toolName: 'bash', callId: 'c1', reason: 'flagged', agent: { session } }, 's1')
  assert.ok(g.denialReasons.has('c1'), 'the rejection recorded its voice in the survivor map')
  // Simulate the eviction: the capped maps dropped the entry, the survivor kept it.
  g.autoDecisions.delete('c1')
  g.chatNotes.delete('c1')
  const rewriter = createDenialRewriter(g)
  const harnessResult = { isError: true, content: [{ type: 'text', text: 'the user rejected tool "bash"' }] }
  const out = await rewriter({ callId: 'c1' }, harnessResult, async () => ({ kind: 'accept' }))
  assert.equal(out.kind, 'block')
  const text = out.feedback.map((b: any) => b.text).join(' ')
  assert.match(text, /Blocked by Vibe Guard/)
  assert.match(text, /NOT by the user/)
  assert.match(text, /out of scope/, 'the classifier reason survives the eviction')
  assert.doesNotMatch(text, /the user rejected/)
  assert.equal(g.denialReasons.has('c1'), false, 'the survivor is consumed once')
  // After consumption there is no voice left: the result passes through.
  const pass = await rewriter({ callId: 'c1' }, harnessResult, async () => ({ kind: 'accept' }))
  assert.equal(pass.kind, 'accept')
})

// ---------------------------------------------------------------------------
// The gate: sandbox-escalation retries in the auto tier
// ---------------------------------------------------------------------------

function pipelineHarness(reviewer: (input: ReviewInput) => Promise<Verdict>, table = DEFAULT_TABLE) {
  const g = core(table, reviewer)
  let prompted = false
  const listeners: Array<[string, (...args: any[]) => Promise<any>]> = []
  const ctx = {
    tools: { executable: () => undefined, checkGuards: () => undefined, schemas: () => [], register: () => () => {} },
    on: (point: string, fn: any) => { listeners.push([point, fn]); return () => {} },
    waterfall: async (_carrier: unknown, point: string, arg: unknown, terminal: () => Promise<any>) => {
      const entry = listeners.find(([p]) => p === point)
      if (entry === undefined) return terminal()
      return entry[1](arg, terminal)
    },
    get: (key: string) => key === 'approval' ? {
      request: async (req: any) => {
        const entry = listeners.find(([p]) => p === 'approval/request')
        if (entry === undefined) return 'unavailable'
        return entry[1](req, async () => { prompted = true; return 'unavailable' })
      },
    } : undefined,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
  }
  ctx.on('tools/pre-execute', createGate(g))
  ctx.on('approval/request', createAnswerer(g))
  ctx.on('tools/post-execute', createDenialRewriter(g))
  const pipeline = new ToolExecutionPipeline(ctx)
  const run = async (name: string, args: unknown, callId = 'c1') => pipeline.prepare({
    callId, name, arguments: args,
    agent: { session: { id: 's1', header: { cwd: WORKSPACE }, append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } },
    signal: new AbortController().signal,
  })
  return { core: g, run, wasPrompted: () => prompted }
}

const escalate = { sandbox_permissions: 'danger-full-access', justification: 'the user asked me to run the full check' }

test('a benign escalation retry passes without a reviewer call', async () => {
  let calls = 0
  const h = pipelineHarness(async () => { calls++; return 'ask' as Verdict })
  const out = await h.run('bash', { command: 'ls -la', ...escalate })
  assert.equal(out.kind, 'dispatch', 'read-only is BENIGN: its escalation is a formality')
  assert.equal(calls, 0, 'no reviewer round trip for a benign class')
  assert.equal(h.core.autoDecisions.get('c1')?.outcome, 'allowed-once', 'the decision is cached for the approval seam')
})

test('an escalation retry of a reviewer-refused call is blocked at the gate in the classifier voice', async () => {
  const h = pipelineHarness(async () => ({ v: 'ask', reason: 'it goes beyond what the user asked' }))
  // `outside-workspace` is auto in DEFAULT_TABLE, so the gate lets the command
  // through — but the escalation rides along and must be decided in the auto
  // tier HERE, never in the harness's approval synthesis.
  const out = await h.run('write', { file_path: '/home/u/other/x.ts', ...escalate })
  assert.equal(out.kind, 'post-result')
  assert.equal(out.result.isError, true)
  const text = textOf(out.result)
  assert.match(text, /Blocked by Vibe Guard/, 'blocked outright in the guard voice')
  assert.match(text, /NOT by the user/, 'the agent is told the user never saw this call')
  assert.match(text, /auto-approval classifier/, 'the decider is named as the classifier model')
  assert.match(text, /goes beyond what the user asked/, 'the classifier reason is quoted')
  assert.doesNotMatch(text, /the user rejected/, 'no harness-style user-rejection text')
  assert.equal(h.wasPrompted(), false, 'the approval channel (and the user) is never reached')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
})

test('an escalation retry of a reviewer-allowed call runs — the gate review is reused', async () => {
  let calls = 0
  const h = pipelineHarness(async () => { calls++; return 'allow' as Verdict })
  const out = await h.run('write', { file_path: '/home/u/other/x.ts', ...escalate })
  assert.equal(out.kind, 'dispatch', 'the reviewer allowed the command; the escalation rides that decision')
  assert.equal(calls, 1, 'exactly one review — the cached allowed-once decision, never a second model call')
  assert.equal(h.wasPrompted(), false)
})

test('at the ask tier (guard off) the gate never intercepts — the user is still asked', async () => {
  const h = pipelineHarness(async () => 'ask' as Verdict, STRICT_TABLE)
  h.core.applyTier('ask')
  const out = await h.run('write', { file_path: '/home/u/other/x.ts', ...escalate })
  // The ask tier delegates: the guard stands down and the host's own approval
  // flow decides — there "the user rejected" is CORRECT, because a human saw
  // the prompt. The classifier-voice interception is auto-tier only.
  assert.equal(out.kind, 'dispatch', 'the gate stands down at the ask tier')
  assert.equal(h.wasPrompted(), false, 'nothing was pre-decided by the guard')
  assert.equal(h.core.autoDecisions.size, 0, 'no auto-tier decision was cached')
})
test('the sandbox hint no longer promises a user prompt in the auto tier', async () => {
  const g = new VibeGuard()
  const rewriter = createDenialRewriter(g)
  const result = { isError: true, content: [{ type: 'text', text: '[sandbox: escalation available — the approval prompt asks the user]' }] }
  const out: any = await rewriter({ callId: 'c9', agent: { session: { id: 's1' } } }, result, async () => ({ kind: 'accept' }))
  assert.equal(out.kind, 'accept')
  assert.doesNotMatch(out.content[0].text, /asks the user/)
  assert.match(out.content[0].text, /classifier decides/)
  g.applyTier('ask', 's1')
  const pass: any = await rewriter({ callId: 'c9', agent: { session: { id: 's1' } } }, result, async () => ({ kind: 'accept' }))
  assert.equal(pass.content, undefined, 'at the ask tier the prompt is real: untouched')
})

test('a reviewer FAILURE is reported as a failure, not as a classifier refusal, and is not sticky', async () => {
  let calls = 0
  const h = pipelineHarness(async () => { calls++; throw new Error('the review timed out after 30s') })
  const out = await h.run('write', { file_path: '/home/u/other/x.ts', ...escalate })
  const text = textOf(out.result)
  assert.match(text, /could not review it \(the review timed out after 30s\)/)
  assert.match(text, /NOT a verdict on the command/)
  assert.doesNotMatch(text, /refused it/, 'a timeout must not read as a refusal')
  // Not sticky: the same call reviews again instead of replaying a stored ask.
  const again = await h.run('write', { file_path: '/home/u/other/x.ts', ...escalate }, 'c2')
  assert.equal(calls, 2, 'a failed review is retried, not cached')
  assert.match(textOf(again.result), /could not review it/)
})

test('unreadable reviewer output is a failure too', async () => {
  const { parseVerdictDetail } = await import('../src/reflect/index.ts')
  assert.match(parseVerdictDetail('I think maybe').failed ?? '', /no readable verdict/)
  assert.equal(parseVerdictDetail('{"decision":"ask","reason":"x"}').failed, undefined)
})

test('a tripped reviewer backstop is named in the block, not hidden behind "deterministic policy"', async () => {
  const h = pipelineHarness(async () => { throw new Error('boom') })
  for (let i = 0; i < 3; i++) await h.run('write', { file_path: `/home/u/other/x${i}.ts`, ...escalate }, `c${i}`)
  const out = await h.run('write', { file_path: '/home/u/other/y.ts', ...escalate }, 'c9')
  const text = textOf(out.result)
  assert.match(text, /classifier is off for this session \(3 reviewer failures in a row; it retries automatically after 60s\)/)
  assert.doesNotMatch(text, /deterministic policy refused/)
})

test('the per-session review limit is named too', async () => {
  const r = new Reflector(async () => 'allow' as Verdict, 3, 2)
  const input = { scope: 's', command: 'x', cls: 'exec', reason: '', userMessages: [] } as ReviewInput
  assert.equal(r.unavailableReason('s'), null)
  await r.justify(input, 'a'); await r.justify(input, 'b')
  assert.match(r.unavailableReason('s') ?? '', /2-review limit/)
})

test('deterministic blocks never say a user decision is pending or that a reviewer decides', async () => {
  // R2: the policy carries its own agent-facing wording (`agentReason`) — the
  // gate no longer regex-rewrites policy strings. Both wordings keep the same
  // meaning the old agentFacing() rewrites produced.
  const { Policy } = await import('../src/policy/index.ts')
  const { VibeGuard } = await import('../src/guard/index.ts')
  const g = new VibeGuard(STRICT_TABLE)
  const base = { fingerprint: 'fp', scope: 's1', host: null, tool: 'bash', command: 'x' }
  const r = g.policy.resolve({ ...base, cls: 'destructive' })
  assert.equal(r.agentReason, 'class "destructive" is not auto-allowed.')
  assert.equal(r.reason, 'ask: class "destructive" requires a decision.', 'the audit/ask wording is unchanged')
  const secrets = g.policy.resolve({ ...base, cls: 'secrets', command: 'cat .env' })
  assert.equal(secrets.agentReason, 'cat .env touches a secrets path. No reviewer cleared it.')
  assert.doesNotMatch(secrets.agentReason ?? '', /reviewer decides|^ask:/)
  const opaque = g.policy.resolve({ ...base, cls: 'exec', opaque: true, command: 'echo $HOME' })
  assert.match(opaque.agentReason ?? '', /^the command cannot be parsed/, 'the ask: prefix is gone in the agent copy')
})

test('vibe_guard_justify says refused / failed in the auto tier, never a bare "ask"', async () => {
  const { justifyOutcome } = await import('../src/gate/index.ts')
  const g = new VibeGuard()
  g.reflect = new Reflector(async () => ({ v: 'ask', reason: 'beyond the task' }) as any)
  const input = { scope: 's1', command: 'x', cls: 'exec', reason: '', userMessages: [] } as ReviewInput
  const v = await g.reflect.justify(input, 'fp1')
  const refused = justifyOutcome(g, 's1', 'fp1', v)
  assert.equal(refused.verdict, 'refused')
  assert.match(refused.next, /not the user: beyond the task/)
  g.reflect = new Reflector(async () => { throw new Error('boom') })
  const failedV = await g.reflect.justify(input, 'fp2')
  assert.equal(justifyOutcome(g, 's1', 'fp2', failedV).verdict, 'failed')
  g.applyTier('ask', 's1')
  const asked = justifyOutcome(g, 's1', 'fp1', 'ask')
  assert.equal(asked.verdict, 'ask', 'guard off: the user really is asked')
  assert.match(asked.next, /user will be asked/)
})

test('block text: a reasonless refusal says so; only the classifier is told chat can unblock it', async () => {
  const { classifierDenyReason } = await import('../src/gate/index.ts')
  const cls = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it (it gave no reason)')
  assert.match(cls, /gave no reason/)
  assert.match(cls, /says in chat that they want this/)
  const det = classifierDenyReason('deterministic policy', 'the deterministic policy refused it (x)')
  assert.doesNotMatch(det, /says in chat/, 'the deterministic policy ignores chat — do not promise otherwise')
  const fail = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier could not review it (timeout)')
  assert.match(fail, /Retry the exact call once/)
  assert.doesNotMatch(fail, /Do not retry/)
})
