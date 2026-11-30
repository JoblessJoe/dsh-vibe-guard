/**
 * Gate tests: the decision path, including fail-closed without an answerer.
 *
 * Run: node --import tsx --test tests/gate.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createGate, resolveAsk } from '../src/gate.ts'
import { Policy, DEFAULT_TABLE } from '../src/policy.ts'
import { TrustLedger } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'
import { Audit } from '../src/audit.ts'

const WORKSPACE = '/home/jo/dsh/projects/vibe-guard'

function fakeGuard() {
  const ledger = new TrustLedger()
  const network = new NetworkGate()
  const capabilities = new CapabilityRegistry()
  const audit = new Audit()
  const policy = new Policy(ledger, network, capabilities, DEFAULT_TABLE)
  return { policy, ledger, network, capabilities, audit, revoke: (f) => ledger.revoke(f) || capabilities.revoke(f) }
}

const session = { id: 's1', header: { cwd: WORKSPACE } }
const exec = (name, command, callId = 'c1') => ({ name, callId, arguments: { command }, agent: { session } })
const allowNext = async () => ({ kind: 'allow' })
const answerer = (outcome) => ({ request: async () => outcome })

test('read-only passes through to next() without prompting', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const seen = []
  const d = await gate(exec('bash', 'ls -la'), async () => { seen.push('next'); return { kind: 'allow' } })
  assert.equal(d.kind, 'allow')
  assert.deepEqual(seen, ['next'], 'auto must delegate to next(), not answer for the pipeline')
  assert.equal(g.audit.size, 1)
  assert.equal(g.audit.view('s1')[0].outcome, 'auto')
})

test('write outside workspace returns ask, not deny', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const d = await gate({ name: 'write', callId: 'c2', arguments: { file_path: '/home/jo/other/x.ts' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'ask')
  assert.match(d.reason, /outside-workspace/)
  // The capability being asked for is recorded so the UI can show it.
  assert.ok(g.capabilities.view('s1').grants.some((gr) => gr.capability.kind === 'write'))
})

test('secrets path denies even when the pipeline would allow', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  // A grant exists for this exact command — deny tier still wins.
  const call = { name: 'bash', callId: 'c3', arguments: { command: 'cat /home/jo/.ssh/id_ed25519' }, agent: { session } }
  g.ledger.grant('bash:/home/jo/.ssh/id_ed25519', 's1', 'user')
  const d = await gate(call, allowNext)
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /deny tier/)
})

test('fail closed without an answerer', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const ask = await gate(exec('bash', 'rm -rf build/'), allowNext)
  assert.equal(ask.kind, 'ask', 'the gate asks; the pipeline resolves it')
  const resolved = await resolveAsk(g, exec('bash', 'rm -rf build/'), ask)
  assert.equal(resolved.kind, 'deny', 'no answerer → fail closed, never auto-allow')
  assert.match(resolved.reason, /fail closed/)
})

test('approval answer resolves ask, and records the domain for the session', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const call = exec('bash', 'curl https://api.example.com/x')
  const ask = await gate(call, allowNext)
  assert.equal(ask.kind, 'ask')

  const resolved = await resolveAsk(g, call, ask, answerer('allowed-once'))
  assert.equal(resolved.kind, 'allow')
  assert.ok(g.network.allowed('s1', 'api.example.com'), 'first use records the domain')

  // Same domain, same session → no prompt at all.
  const second = await gate(exec('bash', 'curl https://api.example.com/y'), allowNext)
  assert.equal(second.kind, 'allow')

  const other = await gate(exec('bash', 'curl https://evil.example.net/z'), allowNext)
  assert.equal(other.kind, 'ask')
})

test('rejected approval denies; cancelled approval cancels', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const call = exec('bash', 'rm -rf build/')
  const ask = await gate(call, allowNext)
  assert.equal((await resolveAsk(g, call, ask, answerer('rejected'))).kind, 'deny')
  assert.equal((await resolveAsk(g, call, ask, answerer('cancelled'))).kind, 'cancel')
  assert.equal((await resolveAsk(g, call, ask, answerer('unavailable'))).kind, 'deny')
})

test('always-allow grant covers the exact parsed command only', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const approved = await gate(exec('bash', 'rm -rf build/'), allowNext)
  assert.equal(approved.kind, 'ask')

  const fingerprint = g.audit.view('s1')[0].fingerprint
  g.ledger.grant(fingerprint, 's1', 'user')

  const again = await gate(exec('bash', 'rm -rf build/'), allowNext)
  assert.equal(again.kind, 'allow')

  const different = await gate(exec('bash', 'rm -rf ../data'), allowNext)
  assert.equal(different.kind, 'ask', 'the grant is the exact AST, not a glob')
})

test('aborted signal cancels before dispatch', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const controller = new AbortController()
  controller.abort()
  const d = await gate({ ...exec('bash', 'rm -rf build/'), signal: controller.signal }, allowNext)
  assert.equal(d.kind, 'cancel')
})

test('non-policy tools pass through untouched', async () => {
  const g = fakeGuard()
  const gate = createGate(g)
  const d = await gate({ name: 'web_search', arguments: { query: 'x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow')
  assert.equal(g.audit.size, 0, 'tools outside the fence are not classified')
})
