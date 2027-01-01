/**
 * BUG-69: the user's explicit chat approval must reach the reviewer.
 *
 * The user answered an ask_user_question with "pls you do the drop table"; the retry
 * of the DROP TABLE was still blocked because (1) the answer arrives as a
 * `user/message` with source.kind `user-question-reply`, which the tracker
 * dropped (only `user` counted), so the reviewer saw the bare command with no
 * approval in its user messages, and (2) the stale `ask` verdict (60s dedupe)
 * blocked a retry without a fresh review.
 *
 * Run: node --import tsx --test tests/user-chat-approval-reaches-reviewer.spec.ts
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { ToolExecutionPipeline } = await import((process.env.DSH_SRC ?? '') + '/packages/core/tools/lib/pipeline.js')
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createAnswerer } from '../src/gate/index.ts'
import { Reflector, type ReviewInput, type Verdict } from '../src/reflect/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive']

function harness(reviewer: (input: ReviewInput, signal?: AbortSignal) => Promise<Verdict>) {
  const userText = new UserTextTracker()
  const core = new VibeGuard(STRICT_TABLE, null, userText)
  core.reflect = new Reflector(reviewer)
  core.autoReview = { enabled: true, classes: new Set(CLASSES) }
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
  ctx.on('approval/request', createAnswerer(core))

  const pipeline = new ToolExecutionPipeline(ctx)
  const run = async (name: string, args: unknown, callId = 'c1') => pipeline.prepare({
    callId,
    name,
    arguments: args,
    agent: { session: { id: 's1', header: { cwd: WORKSPACE }, append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } },
    signal: new AbortController().signal,
  })
  return { core, run, userText }
}

const textOf = (result: any) => result.content?.map((c: any) => c.text).join(' ') ?? ''

/** The harness shape of an ask_user_question answer message (user-questions plugin). */
const QUESTION_REPLY = JSON.stringify({
  kind: 'answer_to_pending_question', tool: 'ask_user_question', callId: 'q1',
  questions: [{ id: 'db_drop', header: 'Test DB fix', question: 'How should we fix the stale stripe table?' }],
  answers: [{ id: 'db_drop', selected: [], custom: 'pls you do the drop table' }],
})

test('a question reply is recorded as the user readable answer', () => {
  const t = new UserTextTracker()
  assert.equal(t.record('s1', { source: { kind: 'user-question-reply' }, content: QUESTION_REPLY }), true)
  const recent = t.recent('s1')
  assert.equal(recent.length, 1)
  assert.match(recent[0], /pls you do the drop table/, 'the custom answer text is kept')
  assert.doesNotMatch(recent[0], /stale stripe table/, 'R9: agent question text is never stored as the user\'s words')
})

test('selected-only answers are recorded too', () => {
  const t = new UserTextTracker()
  const reply = JSON.stringify({
    kind: 'answer_to_pending_question',
    questions: [{ id: 'a', question: 'Proceed?' }],
    answers: [{ id: 'a', selected: ['yes', 'do it'], custom: '' }],
  })
  t.record('s1', { source: { kind: 'user-question-reply' }, content: reply })
  assert.match(t.recent('s1')[0], /yes, do it/)
})

test('non-user sources are still ignored; typed messages still record', () => {
  const t = new UserTextTracker()
  assert.equal(t.record('s1', { source: { kind: 'agent-message' }, content: 'pls drop the table' }), false)
  assert.equal(t.record('s1', { source: { kind: 'subagent-settled' }, content: 'done' }), false)
  assert.equal(t.record('s1', { source: { kind: 'time-context' }, content: 'now' }), false)
  assert.equal(t.record('s1', { source: { kind: 'user' }, content: 'do it' }), true)
  assert.deepEqual(t.recent('s1'), ['do it'])
})

test('unparseable question replies fall back to the raw text, never dropped', () => {
  const t = new UserTextTracker()
  assert.equal(t.record('s1', { source: { kind: 'user-question-reply' }, content: 'not json at all' }), true)
  assert.equal(t.recent('s1')[0], 'not json at all')
})

test('invalidateAsks drops stale ask verdicts, keeps allows and other scopes', async () => {
  let mode: Verdict = 'ask'
  const r = new Reflector(async () => mode)
  await r.justify({ scope: 's1', command: 'a', cls: 'exec', reason: '', userMessages: [] }, 'fp1')
  await r.justify({ scope: 's2', command: 'c', cls: 'exec', reason: '', userMessages: [] }, 'fp3')
  mode = 'allow'
  await r.justify({ scope: 's1', command: 'b', cls: 'exec', reason: '', userMessages: [] }, 'fp2')
  r.invalidateAsks('s1')
  assert.equal(r.peekVerdict('s1', 'fp1'), undefined, 'the stale ask is gone — a retry re-reviews')
  assert.equal(r.peekVerdict('s1', 'fp2'), 'allow', 'allows are consumable one-shots and stay')
  assert.equal(r.peekVerdict('s2', 'fp3'), 'ask', 'other sessions are untouched')
})

test('after the user answers via ask_user_question, the retry is re-reviewed and allowed', async () => {
  const seen: ReviewInput[] = []
  let mode: Verdict = 'ask'
  const h = harness(async (input) => { seen.push(input); return mode })

  // First attempt: the reviewer refuses (it cannot see any approval yet).
  const out1 = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out1.kind, 'post-result', 'first attempt: reviewer refused')
  assert.match(textOf(out1.result), /Blocked by Vibe Guard/)

  // The user answers the agent's question in the chat — the harness relays it as a
  // user-question-reply message; the plugin wires invalidation on every
  // recorded user message (index.ts session/event handler).
  assert.equal(h.userText.record('s1', { source: { kind: 'user-question-reply' }, content: QUESTION_REPLY }), true)
  h.core.reflect!.invalidateAsks('s1')

  // The fresh review sees the approval and allows.
  mode = 'allow'
  const out2 = await h.run('write', { file_path: '/home/u/other/x.ts' }, 'c2')
  assert.equal(out2.kind, 'dispatch', 'the retry executes: the user approved')
  assert.equal(seen.length, 2, 'the retry paid for a FRESH review, not the stale verdict')
  assert.ok(
    seen[1].userMessages.some((m) => m.includes('pls you do the drop table')),
    'the reviewer now sees the user approval in its user messages',
  )
})
