/**
 * Chat-log feedback (2026-12-26): every call the guard DECIDED (reviewer
 * allow, user-instruction allow, or block) carries one small deterministic
 * `[vibe-guard] ...` line in its tool result — the agent AND the user see what
 * happened. Plain unflagged calls pass through untouched, and nothing leaks
 * into the system prompt.
 *
 * These run the FULL prepare → dispatch → complete flow against the real dsh
 * pipeline, so the notes are asserted where the model actually sees them: the
 * final result content after post-execute.
 *
 * Run: node --import tsx --test tests/chatlog.spec.ts
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

const PIPELINE_MOD = (process.env.DSH_SRC ?? '/nonexistent') + '/packages/core/tools/lib/pipeline.js'
const HAVE_PIPELINE = existsSync(PIPELINE_MOD)
const { ToolExecutionPipeline } = HAVE_PIPELINE
  ? await import(PIPELINE_MOD)
  : { ToolExecutionPipeline: null as unknown as new (ctx: unknown, source?: unknown) => any }
const it = HAVE_PIPELINE ? test : ((name: string, fn: any) => test.skip(name, fn))
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createAnswerer, createDenialRewriter, CHAT_TAG } from '../src/gate/index.ts'
import { Reflector, type ReviewInput, type Verdict } from '../src/reflect/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const CLASSES = ['network', 'outside-workspace', 'destructive', 'exec', 'secrets']

/** A registered fake tool: the body returns `{}` and renders one text block. */
const FAKE_TOOL = {
  name: 'fake',
  description: 'fake',
  parameters: { type: 'object', properties: {}, additionalProperties: true },
  output: {
    schema: { type: 'object', properties: {}, additionalProperties: true } as any,
    render: () => [{ type: 'text', text: 'tool-output' }],
  },
  execute: async () => ({}),
}

function harness(reviewer?: (input: ReviewInput, signal?: AbortSignal) => Promise<Verdict>) {
  const core = new VibeGuard(STRICT_TABLE, null, new UserTextTracker())
  if (reviewer !== undefined) {
    core.reflect = new Reflector(reviewer)
    core.autoReview = { enabled: true, classes: new Set(CLASSES) }
  }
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
    // Variadic like the real cordis waterfall: post-execute listeners take
    // (exec, result, next); the last positional argument is always the terminal.
    waterfall: async (_carrier: unknown, point: string, ...rest: any[]) => {
      const terminal = rest[rest.length - 1] as () => Promise<any>
      const args = rest.slice(0, -1)
      const entry = listeners.find(([p]) => p === point)
      if (entry === undefined) return terminal()
      return entry[1](...args, terminal)
    },
    get: (key: string) => key === 'approval' ? {
      request: async (req: any) => ctx.waterfall(null, 'approval/request', req, async () => 'unavailable'),
    } : undefined,
    events: { dispatch: () => [] as Array<(exec: any, result: any) => unknown> },
    logger: { warn: () => {}, info: () => {}, error: () => {} },
  }

  ctx.on('tools/pre-execute', createGate(core))
  ctx.on('approval/request', createAnswerer(core))
  ctx.on('tools/post-execute', createDenialRewriter(core))

  // The source override hands the pipeline the fake tool, so dispatch() runs a
  // real body instead of failing on the unregistered name.
  const pipeline = new ToolExecutionPipeline(ctx, { get: () => FAKE_TOOL as any })

  const input = (name: string, args: unknown, callId: string) => ({
    callId, name, arguments: args,
    agent: { session: { id: 's1', header: { cwd: WORKSPACE }, append: () => {}, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } },
    signal: new AbortController().signal,
  })

  /** Full flow: prepare, dispatch the body when allowed, complete through post-execute. */
  const run = async (name: string, args: unknown, callId = 'c1') => {
    const prep = await pipeline.prepare(input(name, args, callId))
    if (prep.kind === 'final-result') return prep.result
    const dispatched = prep.kind === 'dispatch'
      ? await pipeline.dispatch(prep.exec)
      : prep
    return pipeline.complete(prep.exec, dispatched)
  }

  return { core, run }
}

const texts = (result: any): string[] => result.content?.map((c: any) => c.text) ?? []
const noteOf = (result: any): string => texts(result).find((t) => t.startsWith(CHAT_TAG)) ?? ''

it('a reviewer-allowed flagged call runs and the result carries the feedback line', async () => {
  const h = harness(async () => 'allow' as Verdict)
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.isError, false, 'the call ran')
  const note = noteOf(out)
  assert.match(note, /\[vibe-guard\] reviewer allowed this flagged call \(outside-workspace\) in \d+\.\d+s/,
    `the feedback line names the decider, the class, and the review time (got: ${note || '(none)'})`)
  assert.doesNotMatch(note, / — "/, 'a reason-less allow renders cleanly: no empty quote clause')
  assert.deepEqual(texts(out).slice(0, -1), ['tool-output'], 'the original content is untouched, marker last')
  assert.equal(h.core.chatNotes.size, 0, 'the note is consumed once')
})

it('a reviewer allow quotes the reviewer\'s reason sentence', async () => {
  const h = harness(async () => ({ v: 'allow', reason: 'it is a read-only status probe the user\'s task needs' }))
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.isError, false, 'the call ran')
  const note = noteOf(out)
  assert.match(note, /\[vibe-guard\] reviewer allowed this flagged call \(outside-workspace\) in \d+\.\d+s/,
    `the verdict and timing survive (got: ${note || '(none)'})`)
  assert.match(note, / — "it is a read-only status probe the user's task needs"$/,
    'the reviewer\'s own justification is quoted at the end of the line')
  assert.equal(h.core.chatNotes.size, 0, 'the note is consumed once')
})

it('a too-long reviewer reason is capped in the quoted clause', async () => {
  const long = 'a'.repeat(300)
  const h = harness(async () => ({ v: 'allow', reason: long }))
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  const note = noteOf(out)
  assert.match(note, / — "a+…"$/, 'the clause is cut at the cap with an ellipsis')
  assert.ok(note.length <= 260, `the line stays compact — head line + capped quote (got ${note.length} chars)`)
})

it('a blocked call carries the marker next to the reason — once, not duplicated', async () => {
  const h = harness(async () => ({ v: 'ask', reason: 'it deletes files outside the workspace' }))
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.isError, true, 'the call is blocked')
  const all = texts(out).join(' ')
  assert.ok(all.startsWith(CHAT_TAG), 'the marker is the first block')
  assert.equal(texts(out)[0], `${CHAT_TAG} blocked`, 'the marker line itself')
  assert.match(all, /Blocked by Vibe Guard/, 'the classifier-voice reason rides along')
  assert.match(all, /deletes files outside the workspace/, 'the reviewer reason is quoted')
  assert.equal(all.split(CHAT_TAG).length - 1, 1, 'the marker appears exactly once — no duplicated reason')
  assert.equal(h.core.chatNotes.size, 0, 'the note is consumed once')
})

it('a plain unflagged call passes through with no marker', async () => {
  const h = harness()
  const out = await h.run('bash', { command: 'ls -la' })
  assert.equal(out.isError, false)
  assert.deepEqual(texts(out), ['tool-output'], 'no [vibe-guard] text on an unflagged call')
  assert.equal(h.core.chatNotes.size, 0, 'nothing was recorded for a plain call')
})

it('the gate’s own deterministic block also carries the marker (no reviewer)', async () => {
  const h = harness()
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.isError, true)
  assert.equal(texts(out)[0], `${CHAT_TAG} blocked`)
  const all = texts(out).join(' ')
  assert.match(all, /Blocked by Vibe Guard/)
  assert.equal(all.split(CHAT_TAG).length - 1, 1, 'marker once, reason not duplicated')
})
