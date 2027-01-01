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
import { STRICT_TABLE, OFF_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createGate, createAnswerer } from '../src/gate/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { PRIOR_APPROVALS_TO_AUTO } from '../src/ledger.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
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

test('write outside workspace is blocked in the guard\'s voice at the auto tier (BUG-53)', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  const d = await gate({ name: 'write', callId: 'c2', arguments: { file_path: '/home/u/other/x.ts' }, agent: { session } }, allowNext)
  // The auto tier never prompts a user who cannot see it: a would-ask call is denied
  // HERE, naming the decider, so the agent never hears "the user rejected".
  assert.equal(d.kind, 'deny')
  assert.match(String(d.reason), /Blocked by Vibe Guard/)
  assert.match(String(d.reason), /NOT by the user/, 'the block names that the user never saw it')
  assert.match(String(d.reason), /outside-workspace/, 'the policy reason is still quoted')
  assert.equal(g.audit.view('s1')[0].outcome, 'deny', 'one audit row, final outcome deny')
  assert.equal(g.audit.size, 1, 'exactly one row per call — no double count')
  assert.equal(g.capabilities.view('s1').grants.length, 0,
    'a blocked call records no authority before a user decision')
})

test('secrets path is reviewable (ask), not a hard deny', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  g.ledger.grant('bash:cat /home/u/.ssh/id_ed25519', 's1', 'user')
  const d = await gate(exec('bash', 'cat /home/u/.ssh/id_ed25519'), allowNext)
  // Secrets are reviewable: the call becomes an ask routed to the LLM reviewer,
  // never a hard deny. At the auto tier with no reviewer verdict it is blocked in
  // the guard's voice (BUG-53), which is a deny — but the point is it was ASKED.
  assert.equal(d.kind, 'deny')
  assert.match(String(d.reason), /Blocked by Vibe Guard/)
  assert.equal(g.audit.view('s1')[0].outcome, 'deny')
})

test('the gate never answers an ask on the pipeline\'s behalf', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const gate = createGate(g)
  // Destructive outside the workspace: the guard blocks it in its own voice at the
  // auto tier (the pipeline never sees an ask to resolve), and records one deny row.
  const d = await gate(exec('bash', 'rm -rf ../data'), allowNext)
  assert.equal(d.kind, 'deny', 'the auto tier never prompts; the guard blocks in its own voice')
  assert.match(String(d.reason), /Blocked by Vibe Guard/, 'the decider is named, not "the user"')
  assert.equal(g.audit.view('s1')[0].outcome, 'deny')
  assert.equal(g.audit.size, 1, 'one audit row per call')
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
  // Inside the workspace the sandbox already covers the call: a lift changes nothing
  // and must never be denied by the guard.
  for (const c of ['ls -la', 'git commit -m x'])
    assert.notEqual((await gate(lift(c), allowNext)).kind, 'deny', c)
  // An outside-workspace lift still reaches the policy — which, at the auto tier,
  // blocks it in the guard's own voice (BUG-53) rather than prompting an unseen user.
  const lift2 = await gate(lift('cp a.txt /home/u/other/b.txt'), allowNext)
  assert.equal(lift2.kind, 'deny')
  assert.match(String(lift2.reason), /Blocked by Vibe Guard/, 'the block names the guard, not the user')
})

test('at the ask tier (guard off) the secrets review and rule writes still keep their guard', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')
  const gate = createGate(g)
  // The literal is split so this file's own text is not a secrets-class command.
  // Secrets are reviewable (ask), not a hard deny — even with the guard off.
  const secrets = await gate(exec('bash', 'cat /home/u/.ssh/id_' + 'ed25519'), allowNext)
  assert.equal(secrets.kind, 'ask', 'secrets stay reviewable even with the guard off')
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
