/** Reflect (soft blocks) + escalate (hard blocks). */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGate, createAnswerer } from '../src/gate/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { UserTextTracker } from '../src/user-text.ts'
import { Reflector, parseVerdict, ESCALATE_TOOL } from '../src/reflect/index.ts'
import { classify, resolvePath } from '../src/classifier/index.ts'

const cwd = '/tmp/ws'
const session = { id: 's1', header: { cwd } }
let n = 0
const call = (name: string, args: Record<string, unknown>) => ({ name, callId: `c${++n}`, arguments: args, agent: { session } })
const fpOf = (command: string) => classify('bash', { command }, cwd, (p) => resolvePath(p)).fingerprint

function setup(verdict: 'allow' | 'ask' = 'allow') {
  const t = new UserTextTracker()
  const g = new VibeGuard(STRICT_TABLE, null, t)
  g.reflect = new Reflector(async () => verdict)
  const gate = createGate(g)
  const run = (name: string, args: Record<string, unknown>) => gate(call(name, args) as any, async () => ({ kind: 'allow' }) as any)
  return { g, run, t }
}

test('soft block: no bounce; reviewer allow lets exactly one retry through', async () => {
  const { g, run } = setup('allow')
  const cmd = 'mkfs.ext4 /dev/sdb1'
  // No reviewer verdict yet: the first call is blocked in the guard's voice (the
  // auto tier never prompts), then the reviewer allow lets exactly one retry through.
  assert.equal((await run('bash', { command: cmd })).kind, 'deny', 'no bounce: blocked in the guard voice')
  assert.equal(await g.reflect!.justify({ scope: 's1', command: cmd, cls: 'destructive', reason: 'user asked', userMessages: [] }, fpOf(cmd)), 'allow')
  assert.equal((await run('bash', { command: cmd })).kind, 'allow')
  assert.equal((await run('bash', { command: cmd })).kind, 'deny', 'one-shot: the next retry is blocked again')
})

test('soft block: reviewer ask blocks the call in the guard voice', async () => {
  const { g, run } = setup('ask')
  const cmd = 'mkfs.ext4 /dev/sdb2'
  await g.reflect!.justify({ scope: 's1', command: cmd, cls: 'destructive', reason: 'x', userMessages: [] }, fpOf(cmd))
  // The reviewer refused: the auto tier never prompts, so the call is blocked in the
  // guard's voice and the stored `ask` verdict is reused on retry (no second review).
  assert.equal((await run('bash', { command: cmd })).kind, 'deny')
  assert.equal((await run('bash', { command: cmd })).kind, 'deny')
})

test('a reviewer allow lifts a secrets call (secrets are reviewable)', async () => {
  const { g, run } = setup('allow')
  const cmd = 'cat ~/.ssh/id_ed25519'
  await g.reflect!.justify({ scope: 's1', command: cmd, cls: 'secrets', reason: 'x', userMessages: [] }, fpOf(cmd))
  // Secrets are no longer a hard deny: a reviewer allow lets the call through once.
  assert.equal((await run('bash', { command: cmd })).kind, 'allow')
})

test('escalate: always asks the user; a user approval lifts a secrets call, once', async () => {
  const { g, run } = setup()
  const cmd = 'cat ~/.ssh/config'
  // No reviewer verdict yet: the secrets call is blocked in the guard's voice.
  assert.equal((await run('bash', { command: cmd })).kind, 'deny')
  const esc = call(ESCALATE_TOOL, { command: cmd, reason: 'user asked me to check ssh config' })
  assert.equal((await createGate(g)(esc as any, async () => ({ kind: 'allow' }) as any)).kind, 'ask')
  assert.equal((await run('bash', { command: cmd })).kind, 'deny', 'asking is not approval')
  // the user approves: the answerer observes allowed-once
  await createAnswerer(g)({ callId: esc.callId, toolName: ESCALATE_TOOL, agent: { session } }, async () => 'allowed-once')
  assert.equal((await run('bash', { command: cmd })).kind, 'allow')
  assert.equal((await run('bash', { command: cmd })).kind, 'deny', 'one-shot')
})

test('escalate: a rejected prompt records nothing; a user deny rule is never escalated past', async () => {
  const { g, run } = setup()
  const cmd = 'cat ~/.ssh/known_hosts'
  const esc = call(ESCALATE_TOOL, { command: cmd, reason: 'x' })
  await createGate(g)(esc as any, async () => ({ kind: 'allow' }) as any)
  await createAnswerer(g)({ callId: esc.callId, toolName: ESCALATE_TOOL, agent: { session } }, async () => 'rejected')
  assert.equal((await run('bash', { command: cmd })).kind, 'deny')
})

test('LOW-12: escalate records the target\'s computed class, not a hardcoded destructive', async () => {
  const { g } = setup()
  // `cat ~/.ssh/config` classifies as secrets; the escalate bookkeeping must
  // carry that real class into commandByCall (the audit row reads it from there).
  const cmd = 'cat ~/.ssh/config'
  const esc = call(ESCALATE_TOOL, { command: cmd, reason: 'user asked' })
  assert.equal((await createGate(g)(esc as any, async () => ({ kind: 'allow' }) as any)).kind, 'ask')
  assert.equal(g.commandByCall.get(esc.callId!)?.cls, 'secrets')
  assert.equal(g.requestsByCall.get(esc.callId!)?.escalate, fpOf(cmd))
})

test('parseVerdict fails to ask', () => {
  assert.equal(parseVerdict('{"decision":"allow"}'), 'allow')
  assert.equal(parseVerdict('thinking... {"decision":"allow"} done'), 'allow')
  assert.equal(parseVerdict('garbage'), 'ask')
  assert.equal(parseVerdict('{"decision":"maybe"}'), 'ask')
})

test('a soft block is blocked in the guard voice, with no bounce', async () => {
  const { run } = setup('ask')
  const cmd = 'cp a.txt /tmp/elsewhere/c.txt && git reset --hard'
  assert.equal((await run('bash', { command: cmd })).kind, 'deny')
})

// --- 2026-12-29: refusals persist and carry across forms of the same target ---
import { semKey as _semKey } from '../src/reflect/index.ts'
test('refusal is reused for the same target in another form, and cleared by a new user message', async () => {
  let calls = 0
  const r = new Reflector((async () => { calls += 1; return { v: 'ask', reason: 'outside workspace' } }) as any)
  const input = { scope: 's1', command: 'edit f', cls: 'outside-workspace', reason: '', userMessages: [] } as any
  const sem = _semKey('outside-workspace', ['/x/f'], false)
  assert.equal(await r.justify(input, 'edit:/x/f'), 'ask')
  r.mirrorRefusal('s1', 'edit:/x/f', sem)
  assert.equal(r.adoptRefusal('s1', 'bash:python rewrite /x/f', sem), true, 'other form adopts the refusal')
  assert.equal(r.peekVerdict('s1', 'bash:python rewrite /x/f'), 'ask')
  assert.equal(r.isCached('s1', 'bash:python rewrite /x/f'), true)
  assert.equal(calls, 1, 'no second review')
  assert.equal(_semKey('exec', ['/x/f'], true), null, 'opaque calls never share a target key')
  r.invalidateAsks('s1')
  assert.equal(r.adoptRefusal('s1', 'bash:other', sem), false, 'a new user message clears the mirrored refusal too')
})
