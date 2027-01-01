/**
 * Trajectory transparency (2026-12-29): allowed calls are SILENT in the chat
 * but every decision and state change lands in the dsh session log as an
 * ignorable plugin record. Uses the real harness Session + appendPluginRecord
 * when the local checkout exists; skips cleanly otherwise.
 *
 * Run: node --import tsx --test tests/trajectory.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { STRICT_TABLE } from '../src/policy/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createDenialRewriter, CHAT_TAG } from '../src/gate/index.ts'
import { buildRoutes } from '../src/routes/index.ts'
import { Trajectory } from '../src/trajectory.ts'

const SESSION_MOD = (process.env.DSH_SRC ?? '/nonexistent') + '/packages/core/session/lib/index.js'
const HAVE = existsSync(SESSION_MOD)
const it = HAVE ? test : ((n: string, f: any) => test.skip(n, f))
const mod: any = HAVE ? await import(SESSION_MOD) : null

const WORKSPACE = '/home/u/work/vibe-guard'

function setup() {
  const real = mod.Session.create(mod.SessionId('s1'))
  const g = new VibeGuard(STRICT_TABLE)
  g.trajectory = new Trajectory((id) => (id === 's1' ? real : undefined), mod.appendPluginRecord)
  const session = { id: 's1', header: { cwd: WORKSPACE } }
  const records = () => real.snapshotEvents().filter((e: any) => String(e.type).startsWith('plugin:dsh-vibe-guard/'))
  return { g, session, real, records, gate: createGate(g), rewrite: createDenialRewriter(g) }
}
const call = (session: any, name: string, args: any, callId: string) => ({ name, callId, arguments: args, agent: { session } })
const allow = async () => ({ kind: 'allow' })

it('a silent allow writes a decision record and NO chat note', async () => {
  const h = setup()
  await h.gate(call(h.session, 'bash', { command: 'ls -la' }, 'c1'), allow)
  const r = h.records()
  assert.equal(r.length, 1)
  assert.equal(r[0].type, 'plugin:dsh-vibe-guard/decision')
  assert.equal(r[0].ignorable, true)
  assert.equal(r[0].data.outcome, 'auto')
  assert.equal(r[0].data.command, 'ls -la')
  assert.equal(h.g.chatNotes.size, 0, 'allowed calls stay silent in the chat')
})

it('a block writes a decision record too (and keeps its chat note)', async () => {
  const h = setup()
  await h.gate(call(h.session, 'write', { file_path: '/home/u/other/x.ts' }, 'c2'), allow)
  assert.equal(h.records().at(-1).data.outcome, 'deny')
  assert.equal(h.g.chatNotes.get('c2')?.blocked, true)
})

it('the full command is recorded uncut', async () => {
  const h = setup()
  const long = `echo ${'x'.repeat(5000)}`
  await h.gate(call(h.session, 'bash', { command: long }, 'c3'), allow)
  assert.ok(String(h.records().at(-1).data.command).length >= 5000, 'no 2000-char cut')
})

it('events (emit) land in the trajectory as `event` records', () => {
  const h = setup()
  h.g.emit('review', 's1', { prompt: 'FULL PROMPT', answer: 'allow' })
  const e = h.records().at(-1)
  assert.equal(e.type, 'plugin:dsh-vibe-guard/event')
  assert.equal(e.data.kind, 'review')
  assert.equal(e.data.prompt, 'FULL PROMPT')
})

it('a failing append never throws and never changes the decision', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.trajectory = new Trajectory(() => ({}), () => { throw new Error('boom') }, () => {})
  const d = await createGate(g)(call({ id: 's1', header: { cwd: WORKSPACE } }, 'bash', { command: 'ls' }, 'c4'), allow)
  assert.equal(d.kind, 'allow')
  assert.equal(g.trajectory.dropped, 1)
})

it('a tier switch from the UI is logged and shown on the session\'s next tool result', async () => {
  const h = setup()
  const routes = buildRoutes(h.g, (sid, tier) => h.g.applyTier(tier, sid))
  const tier = routes.find((r) => r.path.endsWith('/tier'))!
  await tier.handle(new Request('http://x/api/dsh-vibe-guard/tier', { method: 'POST', body: JSON.stringify({ session: 's1', tier: 'ask' }) }))
  assert.equal(h.records().at(-1).data.kind, 'tier-change')
  const out: any = await h.rewrite(call(h.session, 'read', { file_path: 'a' }, 'c5'), { content: [{ type: 'text', text: 'ok' }], isError: false }, async () => ({ kind: 'accept' }))
  assert.match(out.content.at(-1).text, /\[vibe-guard\] the user switched Vibe Guard to the "ask" tier/)
  const again: any = await h.rewrite(call(h.session, 'read', { file_path: 'a' }, 'c6'), { content: [{ type: 'text', text: 'ok' }], isError: false }, async () => ({ kind: 'accept' }))
  assert.equal(again.content, undefined, 'a notice is shown once')
})

it('a rulesheet edit reaches every listening session once', async () => {
  const h = setup()
  h.g.touchSession('s1')
  const routes = buildRoutes(h.g)
  const rs = routes.find((r) => r.path.endsWith('/rulesheet'))!
  await rs.handle(new Request('http://x/api/dsh-vibe-guard/rulesheet', { method: 'POST', body: JSON.stringify({ allow: ['curl docs'], deny: [], environment: [] }) }))
  const out: any = await h.rewrite(call(h.session, 'read', { file_path: 'a' }, 'c7'), { content: [{ type: 'text', text: 'ok' }], isError: false }, async () => ({ kind: 'accept' }))
  assert.match(out.content.at(-1).text, new RegExp(`\\${CHAT_TAG.slice(0, 1)}vibe-guard\\] the user edited the reviewer rulesheet`))
  const again: any = await h.rewrite(call(h.session, 'read', { file_path: 'a' }, 'c8'), { content: [{ type: 'text', text: 'ok' }], isError: false }, async () => ({ kind: 'accept' }))
  assert.equal(again.content, undefined)
})
