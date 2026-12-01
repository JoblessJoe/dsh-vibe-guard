/**
 * End-to-end test against the REAL dsh tools pipeline (not a reimplementation).
 *
 * Run: node --import tsx --test tests/pipeline.spec.ts
 *
 * Two seams are exercised together:
 *   - `tools/pre-execute` — the gate (deny / allow / ask),
 *   - `approval/request` — the answerer observer, which is the only seam that can
 *     see what an ask actually resolved to.
 *
 * prepare() returns `dispatch` when a call is allowed and `post-result` when it is
 * denied. The fake approval service mirrors the real one: it dispatches the
 * waterfall and fails closed to `unavailable` without a terminal answerer.
 */
import { STRICT_TABLE } from '../src/policy.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ToolExecutionPipeline } from '/home/jo/infra/deepseek-harness/packages/core/tools/lib/pipeline.js'
import { VibeGuard } from '../src/guard.ts'
import { createGate, createAnswerer } from '../src/gate.ts'

const WORKSPACE = '/home/jo/dsh/projects/vibe-guard'

function harness(approvalOutcome = 'unavailable') {
  const core = new VibeGuard(STRICT_TABLE)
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
      // Mirrors ApprovalService.request: audit pair, then the waterfall, terminal
      // default `unavailable`.
      request: async (req: any) => {
        const outcome = await ctx.waterfall(null, 'approval/request', req, async () => approvalOutcome)
        return outcome
      },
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
    agent: { session: { id: 's1', header: { cwd: WORKSPACE }, append: () => {} } },
    signal: new AbortController().signal,
  })

  return { core, run }
}

const textOf = (result: any) => result.content?.map((c: any) => c.text).join(' ') ?? ''

test('read-only call reaches the tool body without prompting', async () => {
  const h = harness()
  const out = await h.run('bash', { command: 'ls -la' })
  assert.equal(out.kind, 'dispatch', 'read-only must not be gated')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'auto')
})

test('write outside the workspace asks and fails closed without an answerer', async () => {
  const h = harness('unavailable')
  const out = await h.run('write', { file_path: '/home/jo/other/x.ts' })
  assert.equal(out.kind, 'post-result')
  assert.equal(out.result.isError, true)
  assert.match(textOf(out.result), /no approval channel/, 'fail closed, never auto-allow')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'ask', 'the gate asked; the pipeline resolved it')
  assert.match(h.core.audit.view('s1')[0].reason, /outside-workspace/)
})

test('secrets path is denied before the answerer is ever consulted', async () => {
  const h = harness('allowed-once')
  const out = await h.run('bash', { command: 'cat /home/jo/.ssh/id_ed25519' })
  assert.equal(out.kind, 'post-result')
  assert.match(textOf(out.result), /deny tier/)
  assert.equal(h.core.audit.view('s1')[0].provenance, 'deny-tier')
  assert.equal(h.core.ledger.size, 0, 'a deny-tier call never reaches the answerer')
})

test('network domain asks once, then the pipeline allows it for the session', async () => {
  const h = harness('allowed-once')
  const first = await h.run('bash', { command: 'curl https://api.example.com/x' }, 'c1')
  assert.equal(first.kind, 'dispatch', 'asked, then answered by the user')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'ask', 'the first use was an ask')
  assert.ok(h.core.network.allowed('s1', 'api.example.com'), 'the answerer recorded the domain')

  const second = await h.run('bash', { command: 'curl https://api.example.com/y' }, 'c2')
  assert.equal(second.kind, 'dispatch')
  assert.equal(h.core.audit.view('s1')[1].outcome, 'auto', 'same domain, same session → no prompt at all')

  const third = await h.run('bash', { command: 'curl https://evil.example.net/z' }, 'c3')
  assert.equal(h.core.audit.view('s1')[2].outcome, 'ask', 'a different domain is still default-deny')
})

test('"always allow" covers the exact parsed command only', async () => {
  const h = harness('allowed-once')
  await h.run('bash', { command: 'rm -rf ../data' }, 'c1')
  const fingerprint = h.core.audit.view('s1')[0].fingerprint
  h.core.ledger.grant(fingerprint, 's1', 'user')

  const same = await h.run('bash', { command: 'rm -rf ../data' }, 'c2')
  assert.equal(same.kind, 'dispatch')
  assert.equal(h.core.audit.view('s1')[1].outcome, 'auto', 'the grant covers this exact parsed command')

  // A different parsed command is a different fingerprint. Use a target outside the
  // workspace, because destructive inside it is auto by the sandbox rule, not by a grant.
  await h.run('bash', { command: 'rm -rf ../other' }, 'c3')
  assert.equal(h.core.audit.view('s1')[2].outcome, 'ask', 'a different parsed command still asks')
})

test('a single approval does not create a persistent grant', async () => {
  const h = harness('allowed-once')
  await h.run('bash', { command: 'rm -rf ../data' }, 'c1')
  const fingerprint = h.core.audit.view('s1')[0].fingerprint
  assert.equal(h.core.ledger.view('s1').grants.length, 0, 'allowed-once is one-shot')

  // Only N identical prior approvals downgrade the class default.
  for (let i = 0; i < 3; i++) await h.run('bash', { command: 'rm -rf ../data' }, `c${2 + i}`)
  assert.equal(h.core.ledger.view('s1').grants.length, 1, 'N identical approvals is the only downgrade path')
})

test('compound command takes the strictest class through the pipeline', async () => {
  const h = harness('unavailable')
  const out = await h.run('bash', { command: 'ls && rm -rf ../data' })
  assert.equal(h.core.audit.view('s1')[0].cls, 'destructive')
  assert.equal(out.kind, 'post-result', 'the read-only half does not make the whole chain safe')
})
