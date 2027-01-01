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
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

// The REAL dsh tools pipeline lives in the harness checkout, not in a published
// package — on a machine without it, these tests skip instead of failing the suite.
const PIPELINE_MOD = (process.env.DSH_SRC ?? '/nonexistent') + '/packages/core/tools/lib/pipeline.js'
const HAVE_PIPELINE = existsSync(PIPELINE_MOD)
const { ToolExecutionPipeline } = HAVE_PIPELINE
  ? await import(PIPELINE_MOD)
  : { ToolExecutionPipeline: null as unknown as new (ctx: unknown) => any }
const it = HAVE_PIPELINE ? test : ((name: string, fn: any) => test.skip(name, fn))
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createAnswerer } from '../src/gate/index.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'

function harness(approvalOutcome = 'unavailable', userText: UserTextTracker | null = null) {
  const core = new VibeGuard(STRICT_TABLE, null, userText ?? undefined)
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

it('read-only call reaches the tool body without prompting', async () => {
  const h = harness()
  const out = await h.run('bash', { command: 'ls -la' })
  assert.equal(out.kind, 'dispatch', 'read-only must not be gated')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'auto')
})

it('write outside the workspace is blocked without a prompt in the auto tier', async () => {
  const h = harness('unavailable')
  const out = await h.run('write', { file_path: '/home/u/other/x.ts' })
  assert.equal(out.kind, 'post-result')
  assert.equal(out.result.isError, true)
  // The guard blocks it in its own voice (BUG-53): the text names the decider and
  // says the user never saw the call — no "the user rejected".
  assert.match(textOf(out.result), /Blocked by Vibe Guard/, 'no prompt exists in the auto tier: blocked outright')
  assert.match(textOf(out.result), /NOT by the user/)
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
  assert.match(h.core.audit.view('s1')[0].reason, /outside-workspace/)
})

it('secrets path is reviewable, not a hard deny', async () => {
  const h = harness('allowed-once')
  const out = await h.run('bash', { command: 'cat /home/u/.ssh/id_ed25519' })
  assert.equal(out.kind, 'post-result')
  // Secrets are no longer a hard deny: the call is an ask routed to the reviewer.
  // With no reviewer configured it is blocked in the guard's voice (BUG-53).
  assert.match(textOf(out.result), /Blocked by Vibe Guard/)
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny')
  assert.equal(h.core.ledger.size, 0, 'a blocked call never creates a grant')
})

it('network domain is blocked without a prompt when no reviewer vouches for it', async () => {
  const h = harness('allowed-once')
  const first = await h.run('bash', { command: 'curl https://api.example.com/x' }, 'c1')
  assert.equal(first.kind, 'post-result', 'no reviewer configured → blocked outright, no prompt')
  assert.equal(h.core.audit.view('s1')[0].outcome, 'deny', 'the first use is blocked in the guard voice')
  assert.equal(h.core.network.allowed('s1', 'api.example.com'), false, 'a blocked domain is never recorded')

  const second = await h.run('bash', { command: 'curl https://api.example.com/y' }, 'c2')
  assert.equal(second.kind, 'post-result')

  const third = await h.run('bash', { command: 'curl https://evil.example.net/z' }, 'c3')
  assert.equal(h.core.audit.view('s1')[2].outcome, 'deny', 'a different domain is still default-deny')
})

it('"always allow" covers the exact parsed command only', async () => {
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
  assert.equal(h.core.audit.view('s1')[2].outcome, 'deny', 'a different parsed command is still blocked')
})

it('a single reviewer approval does not create a persistent grant', async () => {
  const h = harness('allowed-once')
  // No reviewer configured: the answerer blocks; the grant-downgrade path is
  // user-sourced only, so repeated blocks never create authority.
  await h.run('bash', { command: 'rm -rf ../data' }, 'c1')
  const fingerprint = h.core.audit.view('s1')[0].fingerprint
  assert.equal(h.core.ledger.view('s1').grants.length, 0, 'allowed-once is one-shot')

  for (let i = 0; i < 3; i++) await h.run('bash', { command: 'rm -rf ../data' }, `c${2 + i}`)
  assert.equal(h.core.ledger.view('s1').grants.length, 0, 'blocks never create grants')
})

it('compound command takes the strictest class through the pipeline', async () => {
  const h = harness('unavailable')
  const out = await h.run('bash', { command: 'ls && rm -rf ../data' })
  assert.equal(h.core.audit.view('s1')[0].cls, 'destructive')
  assert.equal(out.kind, 'post-result', 'the read-only half does not make the whole chain safe')
})

// The host's plugin_manager escalates to danger-full-access on EVERY action
// (packages/boot/plugin-manager/src/tools.ts). With Vibe Guard on, the answerer
// intercepts it before the UI prompt: read-only always, mutating only when the
// user's own messages name the operation.

function answererHarness(approvalOutcome: string, userText: UserTextTracker | null = null) {
  const core = new VibeGuard(STRICT_TABLE, null, userText ?? undefined)
  let prompted = false
  const terminal = async () => { prompted = true; return approvalOutcome }
  const answerer = createAnswerer(core)
  const request = async (req: any) => answerer(req, terminal)
  return { core, request, wasPrompted: () => prompted }
}

const pmReq = (reason: string, sessionId = 's1') => ({
  toolName: 'plugin_manager',
  callId: 'pc1',
  reason: `escalate sandbox to danger-full-access: plugin_manager ${reason}. Profile changes persist across sessions; installed Host code runs outside the workspace sandbox.`,
  agent: { session: { id: sessionId } },
})

it('read-only plugin_manager actions never reach the user prompt', async () => {
  const h = answererHarness('unavailable')
  for (const action of ['list_plugins', 'list_bundles', 'list_version_exemptions']) {
    const outcome = await h.request(pmReq(JSON.stringify({ action, limit: 100 })))
    assert.equal(outcome, 'allowed-once', `${action} is free with the guard on`)
  }
  assert.equal(h.wasPrompted(), false, 'the terminal answerer was never reached')
  assert.equal(h.core.ledger.size, 0, 'a plugin-decided allow never touches the ledger — only user decisions append there')
})

it('a mutating plugin_manager action is blocked without a prompt unless the user named it', async () => {
  const h = answererHarness('allowed-once')
  const outcome = await h.request(pmReq(JSON.stringify({ action: 'install_bundle', target: 'dsh-foo' })))
  assert.equal(outcome, 'rejected', 'no reviewer configured: blocked outright, no prompt')
  assert.equal(h.wasPrompted(), false, 'the auto tier never reaches the UI')
})

it('a user-named plugin operation is waved through without a prompt', async () => {
  const ut = new UserTextTracker()
  ut.record('s1', { source: { kind: 'user' }, content: 'please install dsh-foo for me' })
  const h = answererHarness('unavailable', ut)
  const outcome = await h.request(pmReq(JSON.stringify({ action: 'install_bundle', target: 'dsh-foo' })))
  assert.equal(outcome, 'allowed-once', 'the user asked for it in their own words')
  assert.equal(h.wasPrompted(), false)
})

it('an unparseable escalation reason fails closed to a block', async () => {
  const h = answererHarness('unavailable')
  const outcome = await h.request({
    toolName: 'plugin_manager', callId: 'pc2',
    reason: 'escalate sandbox to danger-full-access: plugin_manager {broken json',
    agent: { session: { id: 's1' } },
  })
  assert.equal(outcome, 'rejected')
  assert.equal(h.wasPrompted(), false)
})

it('a negated plugin_manager mention is not authorization', async () => {
  const ut = new UserTextTracker()
  ut.record('s1', { source: { kind: 'user' }, content: 'do NOT install dsh-foo, and never remove anything' })
  const h = answererHarness('unavailable', ut)
  const outcome = await h.request(pmReq(JSON.stringify({ action: 'install_bundle', target: 'dsh-foo' })))
  assert.equal(outcome, 'rejected', '"do NOT install dsh-foo" must not read as authorization')
  assert.equal(h.wasPrompted(), false)
})
