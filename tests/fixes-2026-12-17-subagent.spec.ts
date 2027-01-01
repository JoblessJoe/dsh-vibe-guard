/**
 * Subagent lineage (2026-12-17): a subagent session has NO user messages
 * of its own — the user talks to the parent. The reviewer used to see an empty
 * authority list and block task work ("no user request is visible": 14 false
 * blocks in one week of telemetry). The gate now walks `header.parentSession`
 * up to the closest ancestor with user messages and hands those to the reviewer,
 * labeled as task context.
 *
 * Run: node --import tsx --test tests/fixes-2026-12-17-subagent.spec.ts
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { ToolExecutionPipeline } = await import((process.env.DSH_SRC ?? '') + '/packages/core/tools/lib/pipeline.js')
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, userMessagesFor } from '../src/gate/index.ts'
import { Reflector, reviewPrompt, type ReviewInput, type Verdict } from '../src/reflect/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive']

function harness(reviewer: (input: ReviewInput, signal?: AbortSignal) => Promise<Verdict>) {
  const userText = new UserTextTracker()
  const core = new VibeGuard(STRICT_TABLE, null, userText)
  core.reflect = new Reflector(reviewer)
  core.autoReview = { enabled: true, classes: new Set(CLASSES) }
  const sessions = new Map<string, any>()
  core.sessionById = (id) => sessions.get(id)
  const listeners: Array<[string, (arg: any, next: () => Promise<any>) => Promise<any>]> = []

  const ctx: any = {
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
      request: async (req: any) => ctx.waterfall(null, 'approval/request', req, async () => 'unavailable'),
    } : undefined,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
  }

  ctx.on('tools/pre-execute', createGate(core))

  const pipeline = new ToolExecutionPipeline(ctx)
  const run = async (name: string, args: unknown, callId: string, session: any) => pipeline.prepare({
    callId,
    name,
    arguments: args,
    agent: { session },
    signal: new AbortController().signal,
  })
  return { core, run, userText, sessions }
}

test('userMessagesFor: own messages win, no lineage walk needed', () => {
  const t = new UserTextTracker()
  t.record('s1', { source: { kind: 'user' }, content: 'do the thing' })
  const guard = new VibeGuard(STRICT_TABLE, null, t)
  const r = userMessagesFor(guard, 's1', { header: { parentSession: 'p1' } })
  assert.deepEqual(r.userMessages, ['do the thing'])
  assert.equal(r.taskContext, false)
})

test('userMessagesFor: subagent walks to the parent\'s user messages', () => {
  const t = new UserTextTracker()
  t.record('parent', { source: { kind: 'user' }, content: 'remove stripe, fix the tests' })
  const guard = new VibeGuard(STRICT_TABLE, null, t)
  const r = userMessagesFor(guard, 'child', { header: { parentSession: 'parent' } })
  assert.deepEqual(r.userMessages, ['remove stripe, fix the tests'])
  assert.equal(r.taskContext, true, 'parent messages are labeled as task context')
})

test('userMessagesFor: walks multi-level lineage, cycle-safe', () => {
  const t = new UserTextTracker()
  t.record('grand', { source: { kind: 'user' }, content: 'the original task' })
  const guard = new VibeGuard(STRICT_TABLE, null, t)
  const sessions = new Map<string, any>([
    ['mid', { header: { parentSession: 'grand' } }],
    ['cycle', { header: { parentSession: 'cycle' } }],
  ])
  guard.sessionById = (id) => sessions.get(id)
  const r = userMessagesFor(guard, 'leaf', { header: { parentSession: 'mid' } })
  assert.deepEqual(r.userMessages, ['the original task'])
  assert.equal(r.taskContext, true)
  const cyc = userMessagesFor(guard, 'x', { header: { parentSession: 'cycle' } })
  assert.deepEqual(cyc.userMessages, [], 'a self-referencing parent does not loop')
})

test('a subagent\'s blocked call is reviewed against the parent\'s user messages', async () => {
  const seen: ReviewInput[] = []
  const h = harness(async (input) => { seen.push(input); return 'allow' })
  // The parent session: the user asked for the work.
  h.userText.record('parent', { source: { kind: 'user' }, content: 'remove the stripe feature and make the tests pass' })
  // The subagent session has no user messages — only the parent link.
  const childSession = {
    id: 'child', header: { cwd: WORKSPACE, parentSession: 'parent' },
    append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }),
  }
  h.sessions.set('child', childSession)
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' }, 'c1', childSession)
  assert.equal(out.kind, 'dispatch', 'the reviewer allows: the task context covers the call')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].taskContext, true)
  assert.match(seen[0].userMessages.join(' '), /stripe/, 'the reviewer sees the user\'s actual task')
  const prompt = reviewPrompt(seen[0])
  assert.match(prompt, /TASK CONTEXT/, 'the prompt labels the messages as parent-session task context')
})

test('a top-level session with no user messages yet still reviews blind (unchanged)', async () => {
  const seen: ReviewInput[] = []
  const h = harness(async (input) => { seen.push(input); return 'ask' })
  const session = {
    id: 'root', header: { cwd: WORKSPACE },
    append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }),
  }
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' }, 'c1', session)
  assert.equal(out.kind, 'post-result', 'no authority anywhere → still blocked')
  assert.equal(seen[0].taskContext, false)
  assert.match(reviewPrompt(seen[0]), /USER MESSAGES/)
})