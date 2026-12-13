/**
 * Gate + answerer tests without a cordis runtime.
 *
 * Run: node --import tsx --test tests/gate.spec.ts
 *
 * The gate returns deny / allow / ask; the pipeline resolves `ask` through
 * ctx.approval. The answerer observer is the seam that records what an ask
 * resolved to. Fail-closed behaviour is asserted here: without an answerer the
 * pipeline denies, and the gate never answers on the pipeline's behalf.
 */
import { STRICT_TABLE, OFF_TABLE } from '../src/policy.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createGate, createAnswerer } from '../src/gate.ts'
import { VibeGuard } from '../src/guard.ts'
import { PRIOR_APPROVALS_TO_AUTO } from '../src/ledger.ts'

const WORKSPACE = '/home/jo/dsh/projects/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }
const exec = (name: string, command: string, callId = 'c1') =>
  ({ name, callId, arguments: { command }, agent: { session } })
const allowNext = async () => ({ kind: 'allow' })

test('read-only passes through to next() without prompting', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  const seen: string[] = []
  const d = await gate(exec('bash', 'ls -la'), async () => { seen.push('next'); return { kind: 'allow' } })
  assert.equal(d.kind, 'allow')
  assert.deepEqual(seen, ['next'], 'auto must delegate to next(), not answer for the pipeline')
  assert.equal(g.audit.size, 1)
  assert.equal(g.audit.view('s1')[0].outcome, 'auto')
})

test('write outside workspace returns ask, not deny', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  const d = await gate({ name: 'write', callId: 'c2', arguments: { file_path: '/home/jo/other/x.ts' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'ask')
  assert.match(d.reason, /outside-workspace/)
  assert.ok(g.capabilities.view('s1').pending.some((p) => p.capability.kind === 'write'),
    'the capability being asked for is recorded as a pending request, not a grant')
  assert.equal(g.capabilities.view('s1').grants.length, 0,
    'an ask records a pending request only — no authority before a user decision')
})

test('secrets path denies even when a grant exists for the exact command', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  g.ledger.grant('bash:cat /home/jo/.ssh/id_ed25519', 's1', 'user')
  const d = await gate(exec('bash', 'cat /home/jo/.ssh/id_ed25519'), allowNext)
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /deny tier/)
})

test('the gate never answers an ask on the pipeline\'s behalf', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  // Destructive inside the workspace is ordinary work the sandbox covers, so use a
  // target outside it to reach the ask path.
  const d = await gate(exec('bash', 'rm -rf ../data'), allowNext)
  assert.equal(d.kind, 'ask', 'the pipeline resolves it; without an answerer it fails closed')
  assert.ok(String(d.reason).includes('escalate'), 'the agent is told to escalate to the user')
})

test('answerer records the domain for the session on approval', async () => {
  // The recording path is the `ask` tier (Vibe Guard off): the gate stands down
  // there, so the ask is recorded directly — the answerer records what the user
  // decided, whatever produced the ask.
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')
  const answerer = createAnswerer(g)
  const call = exec('bash', 'curl https://api.example.com/x')
  g.requestsByCall.set('c1', { tool: 'bash', capability: { kind: 'network', target: 'api.example.com' } as any, scope: 's1', host: 'api.example.com', fingerprint: 'bash:curl https://api.example.com/x' })

  const outcome = await answerer({ id: 'r1', callId: 'c1', toolName: 'bash', reason: 'network: api.example.com', agent: { session } }, async () => 'allowed-once')
  assert.equal(outcome, 'allowed-once')
  assert.ok(g.network.allowed('s1', 'api.example.com'), 'first use records the domain')
})

test('a one-shot approval is not a grant until N identical approvals', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')
  const answerer = createAnswerer(g)
  const fp = 'bash:rm -rf ../data'
  const record = (callId: string) => g.requestsByCall.set(callId, { tool: 'bash', capability: { kind: 'exec' } as any, scope: 's1', host: null, fingerprint: fp })
  record('c1')
  await answerer({ id: 'r1', callId: 'c1', toolName: 'bash', reason: 'x', agent: { session } }, async () => 'allowed-once')
  assert.equal(g.ledger.view('s1').grants.length, 0, 'allowed-once applies only to that request')

  for (let i = 0; i < PRIOR_APPROVALS_TO_AUTO; i++) {
    const id = `c${2 + i}`
    record(id)
    await answerer({ id: `r${2 + i}`, callId: id, toolName: 'bash', reason: 'x', agent: { session } }, async () => 'allowed-once')
  }
  assert.equal(g.ledger.view('s1').grants.length, 1, 'N identical prior approvals is the only downgrade path')
})

test('rejected and cancelled approvals do not append authority', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')
  const answerer = createAnswerer(g)
  for (const outcome of ['rejected', 'cancelled', 'unavailable']) {
    const r = await answerer({ id: 'r', callId: 'c', toolName: 'bash', reason: 'x', agent: { session } }, async () => outcome)
    assert.equal(r, outcome)
  }
  assert.equal(g.ledger.size, 0, 'only user-sourced evidence appends')
})

test('aborted signal cancels before dispatch', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  const controller = new AbortController()
  controller.abort()
  const d = await gate({ ...exec('bash', 'rm -rf build/'), signal: controller.signal }, allowNext)
  assert.equal(d.kind, 'cancel')
})

test('non-policy tools pass through untouched', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  const d = await gate({ name: 'web_search', arguments: { query: 'x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow')
  assert.equal(g.audit.size, 0, 'tools outside the fence are not classified')
})

test('a sandbox lift is never auto-denied: it goes to the normal policy / the user', async () => {
  const g = new VibeGuard({ ...STRICT_TABLE, exec: 'auto' })
  const gate = createGate(g)
  const lift = (command: string) => ({ ...exec('bash', command), arguments: { command, sandbox_permissions: 'danger-full-access' } })
  for (const c of ['ls -la', 'git commit -m x', 'cp a.txt /home/jo/other/b.txt'])
    assert.notEqual((await gate(lift(c), allowNext)).kind, 'deny', c)
})

test('at the ask tier (guard off) the secrets tier and rule writes still keep their guard', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')
  const gate = createGate(g)
  // The literal is split so this file's own text is not a secrets-class command.
  const secrets = await gate(exec('bash', 'cat /home/jo/.ssh/id_' + 'ed25519'), allowNext)
  assert.equal(secrets.kind, 'deny', 'the deny tier survives the guard being off')
  const rule = await gate({ name: 'vibe_guard_rule', callId: 'c9', arguments: { action: 'destructive', effect: 'allow', text: 'x' }, agent: { session } }, allowNext)
  assert.equal(rule.kind, 'ask', 'a rule is still written only by a confirmed call')
  const ls = await gate(exec('bash', 'ls -la', 'c10'), allowNext)
  assert.equal(ls.kind, 'allow', 'everything else is the host\'s call')
})

test('tiers are per session: switching one does not move another', () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask', 'sA')
  g.applyTier('auto', 'sB')
  assert.equal(g.currentTier('sA'), 'ask')
  assert.equal(g.currentTier('sB'), 'auto')
  assert.equal(g.currentTier('sUnseen'), 'auto', 'a session with no entry gets the default')
  g.applyTier('ask') // no session: the restart path sets the default and clears overrides
  assert.equal(g.currentTier('sA'), 'ask')
  assert.equal(g.currentTier('sB'), 'ask')
  assert.equal(g.currentTier(), 'ask')
})
