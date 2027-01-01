/**
 * Auto-approval reviewer: the gate consults the reviewer model automatically at
 * block time (no agent tool round trip), permissive by default, with a
 * deterministic catastrophic floor and a failure backstop.
 *
 * Run: node --import tsx --test tests/autoreview.spec.ts
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { ToolExecutionPipeline } = await import((process.env.DSH_SRC ?? '') + '/packages/core/tools/lib/pipeline.js')
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createAnswerer } from '../src/gate/index.ts'
import { Reflector, resolveReviewRoute, type ReviewInput, type Verdict } from '../src/reflect/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive']

function harness(reviewer: (input: ReviewInput, signal?: AbortSignal) => Promise<Verdict>, reflectorOpts?: { maxConsecutiveFailures?: number; maxPerSession?: number; sampleRate?: number }, approvalOutcome = 'unavailable', classes: string[] = CLASSES) {
  const userText = new UserTextTracker()
  const core = new VibeGuard(STRICT_TABLE, null, userText)
  core.reflect = new Reflector(reviewer, reflectorOpts?.maxConsecutiveFailures ?? 3, reflectorOpts?.maxPerSession ?? 50, undefined, reflectorOpts?.sampleRate ?? 1)
  core.autoReview = { enabled: true, classes: new Set(classes) }
  const listeners: Array<[string, (arg: any, next: () => Promise<any>) => Promise<any>]> = []

  const ctx = {
    tools: {
      executable: () => undefined,
      checkGuards: () => undefined,
      schemas: () => [],
      register: () => () => {},
    },
    on: (point: string, fn: any) => {
      listeners.push([point, fn])
      return () => {}
    },
    waterfall: async (_carrier: unknown, point: string, arg: unknown, terminal: () => Promise<any>) => {
      const entry = listeners.find(([p]) => p === point)
      if (entry === undefined) return terminal()
      return entry[1](arg, terminal)
    },
    get: (key: string) => key === 'approval' ? {
      request: async (req: any) => ctx.waterfall(null, 'approval/request', req, async () => approvalOutcome),
    } : undefined,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
  }

  ctx.on('tools/pre-execute', createGate(core))
  ctx.on('approval/request', createAnswerer(core))

  const pipeline = new ToolExecutionPipeline(ctx)
  const run = async (name: string, args: unknown, callId = 'c1') => pipeline.prepare({
    callId,
    name,
    arguments: args,
    agent: { session: { id: 's1', header: { cwd: WORKSPACE }, append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } },
    signal: new AbortController().signal,
  })

  return { core, run }
}

const textOf = (result: any) => result.content?.map((c: any) => c.text).join(' ') ?? ''
const allow = async () => 'allow' as Verdict
const ask = async () => 'ask' as Verdict

test('reviewer allow waves a blocked call through without prompting', async () => {
  const seen: ReviewInput[] = []
  const h = harness(async (input) => { seen.push(input); return 'allow' })
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.kind, 'dispatch', 'reviewer allow must execute the call')
  assert.equal(seen.length, 1, 'the reviewer was consulted exactly once, at block time')
  assert.equal(seen[0].cls, 'outside-workspace')
  assert.match(seen[0].command, /\/home\/u\/other\/x\.ts/, 'the reviewer sees the bare call')
  const entry = h.core.audit.view('s1').find((d) => d.outcome === 'auto')
  assert.equal(entry?.provenance, 'reviewer', 'audit records the reviewer provenance')
  assert.equal(h.core.ledger.size, 0, 'a reviewer verdict never creates a ledger grant')
})

test('reviewer ask blocks the call — the auto tier never prompts', async () => {
  const h = harness(async () => ({ v: 'ask', reason: 'it deletes files outside the workspace' }))
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.kind, 'post-result')
  assert.equal(out.result.isError, true)
  // The block names the decider (the classifier, NOT the user) and quotes the
  // reviewer's one-sentence reason (BUG-53).
  assert.match(textOf(out.result), /Blocked by Vibe Guard/, 'blocked outright: no prompt exists in the auto tier')
  assert.match(textOf(out.result), /NOT by the user/, 'the agent is told the user never saw this call')
  assert.match(textOf(out.result), /deletes files outside the workspace/, 'the reviewer reason is quoted')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
  assert.equal(h.core.audit.view('s1')[0].provenance, 'reviewer')
})

test('catastrophic calls reach the reviewer too (no hard floor)', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' })
  const out = await h.run('bash', { command: 'rm -rf /' })
  assert.equal(calls, 1, 'the reviewer is consulted even for a catastrophic command')
  assert.equal(out.kind, 'post-result', 'the reviewer refused, so the call is blocked')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
  assert.equal(h.core.audit.view('s1')[0].provenance, 'reviewer', 'the reviewer decided, not a deterministic floor')
})

test('a non-catastrophic destructive call IS reviewable', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  // Outside the workspace: the sandbox does NOT cover it, so it reaches the gate.
  const out = await h.run('bash', { command: 'rm -rf /home/u/other/build/' })
  assert.equal(calls, 1)
  assert.equal(out.kind, 'dispatch')
})

test('reviewer is not consulted for auto classes or when disabled', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  await h.run('bash', { command: 'ls -la' })
  await h.run('write', { file_path: `${WORKSPACE}/src/a.ts` })
  assert.equal(calls, 0, 'read-only and workspace-write never reach the reviewer')

  const h2 = harness(async () => { calls++; return 'allow' })
  h2.core.autoReview = { enabled: false, classes: new Set(CLASSES) }
  const out = await h2.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(calls, 0, 'disabled: straight to the user')
  assert.equal(out.kind, 'post-result')
})

test('three consecutive reviewer failures stop auto-review for the session', async () => {
  let calls = 0
  const h = harness(async () => { calls++; throw new Error('route down') })
  for (let i = 0; i < 3; i++) {
    const out = await h.run('write', { file_path: `/home/u/other/x${i}.ts` }, `c${i}`)
    assert.equal(out.kind, 'post-result', 'a reviewer failure fails closed to the user')
  }
  assert.equal(calls, 3)
  // Fourth block: the backstop kicks in — no reviewer call, straight to the user.
  const out = await h.run('write', { file_path: '/home/u/other/x9.ts' }, 'c9')
  assert.equal(calls, 3, 'past the failure cap the reviewer is skipped')
  assert.equal(out.kind, 'post-result')
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), false)
})

test('a successful review resets the failure streak', async () => {
  let mode: 'fail' | 'ok' = 'fail'
  let calls = 0
  const h = harness(async () => { calls++; if (mode === 'fail') throw new Error('down'); return 'ask' })
  await h.run('write', { file_path: '/home/u/other/a.ts' }, 'c1')
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), true, 'one failure is not a streak')
  mode = 'ok'
  await h.run('write', { file_path: '/home/u/other/b.ts' }, 'c2')
  assert.equal(calls, 2)
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), true, 'success reset the counter')
})

test('maxPerSession caps the reviewer', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' }, { maxPerSession: 2 })
  for (let i = 0; i < 4; i++) await h.run('write', { file_path: `/home/u/other/x${i}.ts` }, `c${i}`)
  assert.equal(calls, 2, 'the cap stops further reviews; blocks still reach the user')
})

test('a retry of the same blocked command does not pay for a second review', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' })
  await h.run('write', { file_path: '/home/u/other/x.ts' }, 'c1')
  await h.run('write', { file_path: '/home/u/other/x.ts' }, 'c2')
  assert.equal(calls, 1, 'the stored ask verdict is reused on retry')
})

test('the reviewer sees the user messages and never the agent prose', async () => {
  const seen: ReviewInput[] = []
  const h = harness(async (input) => { seen.push(input); return 'ask' })
  h.core.userText?.record('s1', { source: { kind: 'user' }, content: 'fetch the report for me' })
  await h.run('bash', { command: 'curl https://example.com/report.pdf' })
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].userMessages, ['fetch the report for me'])
  assert.equal((seen[0] as any).reasoning, undefined, 'no agent-reasoning field leaks into the review')
})
test('the rulesheet reaches the reviewer prompt: allow, deny and environment rules', async () => {
  const seen: string[] = []
  const h = harness(async () => 'ask')
  // The rulesheet is merged in index.ts; here the Reflector is stubbed, so drive
  // reviewPrompt directly with a rulesheet to prove the prompt carries it.
  const { reviewPrompt, BUILTIN_RULES } = await import('../src/reflect/index.ts')
  const text = reviewPrompt({
    scope: 's1', command: 'touch /tmp/x', cls: 'outside-workspace', reason: 'flagged',
    userMessages: ['do the thing'],
    rulesheet: {
      allow: ['writing memory files is always allowed'],
      deny: ['never touch production'],
      environment: ['the trusted repo is ~/dsh/projects/vibe-guard'],
    },
  })
  assert.match(text, /RULESHEET/, 'the prompt announces the rulesheet')
  assert.match(text, /writing memory files is always allowed/, 'the allow rule is in the prompt')
  assert.match(text, /never touch production/, 'the deny rule is in the prompt')
  assert.match(text, /trusted repo is ~\/dsh\/projects\/vibe-guard/, 'the environment fact is in the prompt')
  assert.ok(BUILTIN_RULES.allow.some((r) => /memory/i.test(r)), 'the built-in memory rule exists')
  assert.equal(seen.length, 0)
})

test('a rulesheet allow rule lets the reviewer wave a normally-blocked call through', async () => {
  // The reviewer is the model; with an allow rule for a standing-authorized
  // action it returns allow for a call the per-call judgment would block. The
  // harness reviewer reads the prompt the Reflector built (rulesheet included).
  const h = harness(async (input) => {
    const { reviewPrompt } = await import('../src/reflect/index.ts')
    const text = reviewPrompt(input)
    return /deploying with \.\/deploy\.sh is a standing authorization/.test(text) ? 'allow' : 'ask'
  })
  // Give the Reflector a rulesheet with a standing allow for deploys.
  const { BUILTIN_RULES } = await import('../src/reflect/index.ts')
  h.core.reflect.rulesheet = {
    allow: [...BUILTIN_RULES.allow, 'deploying with ./deploy.sh is a standing authorization'],
    deny: [], environment: [],
  }
  // An outside-workspace write reaches the reviewer (class `outside-workspace`
  // is in the default review set); the rulesheet allow rule waves it through.
  const out = await h.run('write', { file_path: '/home/u/other/deploy-target.txt' })
  assert.equal(out.kind, 'dispatch', 'the allow rule in the rulesheet waved the call through')
})

// --- the reviewer route: configured pin vs the session's own route ------------

test('resolveReviewRoute: unset config = the session route', () => {
  const r = resolveReviewRoute({}, { config: { provider: 'spare', model: 'small-model' } })
  assert.deepEqual(r, { provider: 'spare', model: 'small-model' })
})

test('resolveReviewRoute: a configured pin wins over the session route, per field', () => {
  const header = { config: { provider: 'main', model: 'big-model' } }
  assert.deepEqual(resolveReviewRoute({ provider: 'spare', model: 'small-model' }, header),
    { provider: 'spare', model: 'small-model' }, 'a full pin routes the review to the dedicated model')
  assert.deepEqual(resolveReviewRoute({ model: 'small-model' }, header),
    { provider: 'main', model: 'small-model' }, 'model-only pin keeps the session provider')
  assert.deepEqual(resolveReviewRoute({ provider: 'spare' }, header),
    { provider: 'spare', model: 'big-model' }, 'provider-only pin keeps the session model')
})

test('resolveReviewRoute: blank config fields fall back; reasoningEffort is carried only when set', () => {
  const header = { config: { provider: 'main', model: 'big-model' } }
  assert.deepEqual(resolveReviewRoute({ provider: '  ', model: 'small-model' }, header),
    { provider: 'main', model: 'small-model' })
  const full = resolveReviewRoute({ provider: 'spare', model: 'small', reasoningEffort: 'low' }, header)
  assert.deepEqual(full, { provider: 'spare', model: 'small', reasoningEffort: 'low' })
  assert.equal(resolveReviewRoute({ provider: 'spare', model: 'small' }, header).reasoningEffort, undefined,
    'an unset effort is not invented')
})

test('resolveReviewRoute: no route anywhere throws (counted by the backstop, not silently asked)', () => {
  assert.throws(() => resolveReviewRoute({}, undefined), /no model route/)
  assert.throws(() => resolveReviewRoute({}, { config: { provider: 'main' } }), /no model route/)
})

// --- frequency knobs: sampleRate ----------------------------------------------

test('sampleRate 0: the reviewer never fires, flagged calls block without a review', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' }, { sampleRate: 0 })
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(calls, 0, 'no review was paid for')
  assert.equal(out.kind, 'post-result', 'the flagged call blocks like an unreviewed deterministic refusal')
  assert.match(textOf(out.result), /Blocked by Vibe Guard/)
})

test('sampleRate 1: every flagged call is reviewed (default, today\'s behavior)', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' }, { sampleRate: 1 })
  for (let i = 0; i < 3; i++) await h.run('write', { file_path: `/home/u/other/x${i}.ts` }, `c${i}`)
  assert.equal(calls, 3)
})

test('sampleRate between 0 and 1 reviews a fraction of the flagged calls', async () => {
  // Deterministic by construction: every `shouldReview` roll for one call is the
  // SAME verdict (Math.random is stubbed per-call, not per-roll), so a call is
  // either reviewed end-to-end or skipped end-to-end. The knob gates; it must
  // not change what a reviewed call does.
  const real = Math.random
  try {
    const rolls: number[] = []
    Math.random = () => { rolls.push(roll()); return rolls[rolls.length - 1] }
    let n = 0
    function roll(): number { return n++ % 2 === 0 ? 0.0 : 0.99 }
    let calls = 0
    const h = harness(async () => { calls++; return 'allow' }, { sampleRate: 0.5 })
    for (let i = 0; i < 4; i++) await h.run('write', { file_path: `/home/u/other/x${i}.ts` }, `c${i}`)
    assert.equal(calls, 2, 'half of the flagged calls were reviewed, half skipped')
    assert.equal(h.core.audit.view('s1').filter((d) => d.provenance === 'reviewer').length, 2)
    assert.equal(h.core.audit.view('s1').filter((d) => d.outcome === 'deny').length, 2,
      'a skipped call blocks in the deterministic voice')
  } finally {
    Math.random = real
  }
})

test('a class outside the configured set still reaches the reviewer (2026-12-28)', async () => {
  let calls = 0
  // `destructive` is in CLASSES; `secrets` is not. The configured classes shape
  // the deterministic tier, but with the reviewer ON it judges every flagged
  // call — "call them more often; they make better project-scoped decisions
  // than hard-coded rules".
  const h = harness(async () => { calls++; return 'allow' }, undefined, 'unavailable', ['network', 'outside-workspace'])
  const out = await h.run('bash', { command: 'cat ~/.ssh/id_rsa' })
  assert.equal(calls, 1, 'the reviewer sees even a class outside the configured set')
  assert.equal(out.kind, 'dispatch', 'its allow runs the call')
})

test('rule-write stays unreviewable even with the reviewer on', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  const out = await h.run('vibe_guard_rule', { action: 'allow', target: 'deploy.sh' }, 'rw1')
  assert.equal(calls, 0, 'rule writes are never reviewable')
  assert.equal(out.kind, 'post-result', 'they block in the deterministic voice')
})

const userMsg = (text: string) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })

test('user-named project: reads/writes inside it are never blocked (2026-12-28)', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' })
  h.core.userText!.record('s1', userMsg('pls change the code in project otherproject'))
  // outside-workspace under STRICT_TABLE resolves to `ask`; the user named the
  // target, so the fast-path clears it without any review or prompt.
  const out = await h.run('write', { file_path: '/home/u/other/otherproject/src/x.ts' })
  assert.equal(out.kind, 'dispatch', 'the named project is written without review or prompt')
  assert.equal(calls, 0, 'no reviewer call was spent')
  const row = h.core.audit.view('s1')[0]
  assert.equal(row.outcome, 'auto')
  assert.equal(row.provenance, 'user-instruction')
  assert.match(row.reason, /user named this project/)
})

test('user-named project: a negated mention does not authorize', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  h.core.userText!.record('s1', userMsg('do NOT touch project-secrets, leave it alone'))
  const out = await h.run('write', { file_path: '/home/u/other/project-secrets/x.ts' })
  assert.equal(calls, 1, 'the negated name reaches the reviewer instead of fast-pathing')
  assert.equal(out.kind, 'dispatch', 'the reviewer allow still runs (it is not the fast-path)')
  assert.equal(h.core.audit.view('s1')[0].provenance, 'reviewer')
})

test('user-named project: unnamed projects still gate normally', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' })
  h.core.userText!.record('s1', userMsg('pls change the code in project otherproject'))
  const out = await h.run('write', { file_path: '/home/u/other/elsewhere/x.ts' }, 'c2')
  assert.equal(calls, 1, 'an unnamed target reaches the reviewer')
  assert.equal(out.kind, 'post-result', 'the reviewer refused, so it blocks')
})

test('user-named project: a deny rule still wins', async () => {
  // "pls change the code in project otherproject" names the target, but a
  // confirmed deny rule on that path is permanent and outranks the fast-path.
  const h = harness(async () => 'ask')
  h.core.userText!.record('s1', userMsg('pls change the code in project otherproject'))
  const rule = h.core.rules.propose({
    action: 'workspace-write', target: '/home/u/other/otherproject', effect: 'deny', scope: 'session',
    scopeKey: 's1', expiresAt: null, text: 'never touch otherproject',
    request: 'vibe_guard_rule', sessionId: 's1',
  })
  h.core.rules.confirm(rule.id, 's1', rule.text)
  const out = await h.run('write', { file_path: '/home/u/other/otherproject/src/x.ts' })
  assert.equal(out.kind, 'post-result', 'the deny rule blocks it')
  assert.match(textOf(out.result), /Blocked for good/)
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
})

test('budget exhausted (maxPerSession) → no more reviews, blocks continue', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' }, { maxPerSession: 1 })
  const a = await h.run('write', { file_path: '/home/u/other/a.ts' }, 'c1')
  const b = await h.run('write', { file_path: '/home/u/other/b.ts' }, 'c2')
  assert.equal(calls, 1, 'the budget was spent once')
  assert.equal(a.kind, 'dispatch', 'the reviewed call was allowed')
  assert.equal(b.kind, 'post-result', 'past the budget the flagged call blocks without a review')
})
