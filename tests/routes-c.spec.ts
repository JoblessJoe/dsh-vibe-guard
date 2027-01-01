/** Section C routes: persisted decisions/export, reviewer status+reset, dry-run, suggestions. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_TABLE } from '../src/policy/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { Reflector } from '../src/reflect/index.ts'
import { Telemetry } from '../src/telemetry/telemetry.ts'
import { buildRoutes } from '../src/routes/index.ts'

const mk = () => {
  const g = new VibeGuard(DEFAULT_TABLE)
  g.telemetry = new Telemetry(join(mkdtempSync(join(tmpdir(), 'vg-')), 't.sqlite'))
  return { g, r: buildRoutes(g) }
}
const call = (r: ReturnType<typeof buildRoutes>, path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  r.find((x) => x.path === `/api/dsh-vibe-guard/${path.split('?')[0]}`)!.handle(new Request(`http://x/api/dsh-vibe-guard/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }))
const dec = (id: string, over: Record<string, unknown> = {}) => ({
  id, at: Date.now(), session: 's1', tool: 'bash', command: 'ls', fingerprint: 'fp-ls', cls: 'read-only',
  outcome: 'auto' as const, reason: 'r', provenance: 'class-default' as const, ...over,
})

test('C1/C5 persisted decisions: filter, redact, review join, jsonl export', async () => {
  const { g, r } = mk()
  g.audit.record(dec('a'))
  g.audit.record(dec('b', { command: 'curl -H "Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz123456" x', outcome: 'ask', cls: 'network' }))
  g.audit.record(dec('c', { session: 's2' }))
  g.telemetry!.event('review', 's1', { command: 'ls', prompt: 'PROMPT TEXT', answer: 'allow' })
  const all = await (await call(r, 'decisions?persisted=1&session=s1&review=1')).json()
  assert.equal(all.decisions.length, 2)
  assert.equal(all.decisions.find((d: any) => d.id === 'a').review.prompt, 'PROMPT TEXT')
  const asks = await (await call(r, 'decisions?persisted=1&outcome=ask')).json()
  assert.equal(asks.decisions.length, 1)
  assert.ok(!JSON.stringify(asks).includes('sk-abcdefghijklmnop'), 'secrets are redacted')
  const res = await call(r, 'decisions?persisted=1&format=jsonl')
  assert.match(res.headers.get('content-type')!, /ndjson/)
  assert.equal((await res.text()).trim().split('\n').length, 3)
  // default (no persisted) is unchanged: the in-memory array
  assert.ok(Array.isArray(await (await call(r, 'decisions?session=s1')).json()))
})

test('C1 new routes keep the origin / cross-site fences', async () => {
  const { r } = mk()
  for (const [p, m] of [['decisions?persisted=1', 'GET'], ['reviewer', 'GET'], ['reviewer/reset', 'POST'], ['explain', 'POST'], ['suggestions', 'GET'], ['suggestions/accept', 'POST']] as const) {
    assert.equal((await call(r, p, m, m === 'POST' ? {} : undefined, { 'sec-fetch-site': 'cross-site' })).status, 403, p)
    assert.equal((await call(r, p, m, m === 'POST' ? {} : undefined, { origin: 'http://evil.example' })).status, 403, p)
  }
})

test('C2 reviewer status + user reset emits a state event', async () => {
  const { g, r } = mk()
  g.reflect = new Reflector(async () => 'ask', 2, 5)
  g.reflect.noteFailure('s1'); g.reflect.noteFailure('s1')
  g.reflect.reserve('s1') // tripped → refused
  let s = (await (await call(r, 'reviewer?session=s1')).json()).reviewer
  assert.equal(s.tripped, true)
  assert.ok(s.halfOpenInMs > 0)
  const res = await (await call(r, 'reviewer/reset', 'POST', { session: 's1' })).json()
  assert.equal(res.ok, true)
  assert.equal(res.reviewer.tripped, false)
  assert.equal(res.reviewer.failures, 0)
  assert.equal(g.telemetry!.query({}).length, 0)
  assert.equal((await call(r, 'reviewer/reset', 'POST', { session: 'current' })).status, 400)
  assert.ok(g.takeNotices('s1').some((n) => n.includes('reset the reviewer backstop')))
})

test('C3 dry-run classifies with the real policy, executes nothing', async () => {
  const { r } = mk()
  const safe = await (await call(r, 'explain', 'POST', { command: 'ls -la' })).json()
  assert.equal(safe.cls, 'read-only'); assert.equal(safe.mode, 'auto')
  const net = await (await call(r, 'explain', 'POST', { command: 'ssh evil.example.com' })).json()
  assert.equal(net.cls, 'network'); assert.equal(net.mode, 'ask'); assert.match(net.reason, /allowlist/)
  assert.equal((await call(r, 'explain', 'POST', { command: '' })).status, 400)
})

test('C4 suggestions from repeated click-approvals; accept adds a rulesheet allow line', async () => {
  const { g, r } = mk()
  for (const id of ['1', '2', '3']) g.audit.record(dec(id, { fingerprint: 'fp-x', command: 'make deploy', outcome: 'auto', provenance: 'approval-click', cls: 'exec' }))
  g.audit.record(dec('4', { fingerprint: 'fp-y', provenance: 'approval-click' }))
  const sug = (await (await call(r, 'suggestions')).json()).suggestions
  assert.deepEqual(sug.map((x: any) => x.fingerprint), ['fp-x'])
  assert.equal((await call(r, 'suggestions/accept', 'POST', { fingerprint: 'fp-nope' })).status, 404)
  const ok = await (await call(r, 'suggestions/accept', 'POST', { fingerprint: 'fp-x' })).json()
  assert.equal(ok.ok, true)
  assert.match(g.rulesheets.view().allow[0], /make deploy/)
})
