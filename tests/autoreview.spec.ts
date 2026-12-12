/**
 * Auto-approval reviewer: the gate consults the reviewer model automatically at
 * block time (no agent tool round trip), permissive by default, with a
 * deterministic catastrophic floor and a failure backstop.
 *
 * Run: node --import tsx --test tests/autoreview.spec.ts
 */
import { STRICT_TABLE } from '../src/policy.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ToolExecutionPipeline } from '/home/jo/infra/deepseek-harness/packages/core/tools/lib/pipeline.js'
import { VibeGuard } from '../src/guard.ts'
import { createGate, createAnswerer } from '../src/gate.ts'
import { Reflector, type ReviewInput, type Verdict } from '../src/reflect.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/jo/dsh/projects/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive']

function harness(reviewer: (input: ReviewInput, signal?: AbortSignal) => Promise<Verdict>, reflectorOpts?: { maxConsecutiveFailures?: number; maxPerSession?: number }, approvalOutcome = 'unavailable') {
  const core = new VibeGuard(STRICT_TABLE, null, new UserTextTracker())
  core.reflect = new Reflector(reviewer, reflectorOpts?.maxConsecutiveFailures ?? 3, reflectorOpts?.maxPerSession ?? 50)
  core.autoReview = { enabled: true, classes: new Set(CLASSES) }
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
  const out = await h.run('write', { file_path: '/home/jo/other/x.ts' })
  assert.equal(out.kind, 'dispatch', 'reviewer allow must execute the call')
  assert.equal(seen.length, 1, 'the reviewer was consulted exactly once, at block time')
  assert.equal(seen[0].cls, 'outside-workspace')
  assert.match(seen[0].command, /\/home\/jo\/other\/x\.ts/, 'the reviewer sees the bare call')
  const entry = h.core.audit.view('s1').find((d) => d.outcome === 'auto')
  assert.equal(entry?.provenance, 'reviewer', 'audit records the reviewer provenance')
  assert.equal(h.core.ledger.size, 0, 'a reviewer verdict never creates a ledger grant')
})

test('reviewer ask blocks the call — the auto tier never prompts', async () => {
  const h = harness(ask)
  const out = await h.run('write', { file_path: '/home/jo/other/x.ts' })
  assert.equal(out.kind, 'post-result')
  assert.equal(out.result.isError, true)
  assert.match(textOf(out.result), /rejected/, 'blocked outright: no prompt exists in the auto tier')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'ask')
})

test('catastrophic calls never reach the reviewer: they are blocked outright', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  const out = await h.run('bash', { command: 'rm -rf /' })
  assert.equal(calls, 0, 'the catastrophic floor sits BELOW the judge')
  assert.equal(out.kind, 'post-result', 'blocked outright — the catastrophic floor needs no review')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'ask')
})

test('a non-catastrophic destructive call IS reviewable', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'allow' })
  // Outside the workspace: the sandbox does NOT cover it, so it reaches the gate.
  const out = await h.run('bash', { command: 'rm -rf /home/jo/other/build/' })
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
  const out = await h2.run('write', { file_path: '/home/jo/other/x.ts' })
  assert.equal(calls, 0, 'disabled: straight to the user')
  assert.equal(out.kind, 'post-result')
})

test('three consecutive reviewer failures stop auto-review for the session', async () => {
  let calls = 0
  const h = harness(async () => { calls++; throw new Error('route down') })
  for (let i = 0; i < 3; i++) {
    const out = await h.run('write', { file_path: `/home/jo/other/x${i}.ts` }, `c${i}`)
    assert.equal(out.kind, 'post-result', 'a reviewer failure fails closed to the user')
  }
  assert.equal(calls, 3)
  // Fourth block: the backstop kicks in — no reviewer call, straight to the user.
  const out = await h.run('write', { file_path: '/home/jo/other/x9.ts' }, 'c9')
  assert.equal(calls, 3, 'past the failure cap the reviewer is skipped')
  assert.equal(out.kind, 'post-result')
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), false)
})

test('a successful review resets the failure streak', async () => {
  let mode: 'fail' | 'ok' = 'fail'
  let calls = 0
  const h = harness(async () => { calls++; if (mode === 'fail') throw new Error('down'); return 'ask' })
  await h.run('write', { file_path: '/home/jo/other/a.ts' }, 'c1')
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), true, 'one failure is not a streak')
  mode = 'ok'
  await h.run('write', { file_path: '/home/jo/other/b.ts' }, 'c2')
  assert.equal(calls, 2)
  assert.equal(h.core.reflect.autoReviewAllowed('s1'), true, 'success reset the counter')
})

test('maxPerSession caps the reviewer', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' }, { maxPerSession: 2 })
  for (let i = 0; i < 4; i++) await h.run('write', { file_path: `/home/jo/other/x${i}.ts` }, `c${i}`)
  assert.equal(calls, 2, 'the cap stops further reviews; blocks still reach the user')
})

test('a retry of the same blocked command does not pay for a second review', async () => {
  let calls = 0
  const h = harness(async () => { calls++; return 'ask' })
  await h.run('write', { file_path: '/home/jo/other/x.ts' }, 'c1')
  await h.run('write', { file_path: '/home/jo/other/x.ts' }, 'c2')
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