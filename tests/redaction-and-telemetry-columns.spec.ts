/**
 * Round-2 section F (2026-12-29): redaction perf + gaps, transparency gaps,
 * telemetry columns. Findings R5 R11 R13 R14 R15 R16 R23 R24 R25.
 * Run: node --import tsx --test tests/redaction-and-telemetry-columns.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_TABLE } from '../src/policy/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { createGate } from '../src/gate/index.ts'
import { Trajectory } from '../src/trajectory.ts'
import { Telemetry } from '../src/telemetry/telemetry.ts'
import { buildRoutes } from '../src/routes/index.ts'
import { redactText, redactValue, REDACTED } from '../src/redact.ts'

const WS = '/home/u/work/app'
const session = { id: 's1', header: { cwd: WS } }
const allow = async () => ({ kind: 'allow' })
const call = (name: string, args: any, callId: string, sess = session) => ({ name, callId, arguments: args, agent: { session: sess } })
const tdb = () => join(mkdtempSync(join(tmpdir(), 'vg-f-')), 't.sqlite')

function setup() {
  const recs: Array<{ session: unknown; type: string; data: any }> = []
  const g = new VibeGuard(DEFAULT_TABLE)
  g.trajectory = new Trajectory((id) => id, (s, type, data) => { recs.push({ session: s, type, data }) }, () => {})
  g.telemetry = new Telemetry(tdb())
  const decisions = () => recs.filter((r) => r.type.endsWith('/decision')).map((r) => r.data)
  const events = (kind: string) => recs.filter((r) => r.type.endsWith('/event') && r.data.kind === kind).map((r) => r.data)
  return { g, recs, decisions, events, gate: createGate(g) }
}
const time = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t }

// --- R5 ---------------------------------------------------------------------------
test('R5 a 160 KB command redacts in well under 100 ms (all shapes)', () => {
  for (const blob of ['api_key'.repeat(23_000), 'token'.repeat(32_000), 'a'.repeat(160_000) + 'secret', ('x-' + 'passwd').repeat(20_000)]) {
    assert.ok(time(() => redactText(blob)) < 100, 'redactText is linear and capped')
  }
  const h = setup()
  const big = 'echo ' + 'api_key'.repeat(23_000)
  const ms = time(() => h.g.audit.record({ id: 'big', at: 1, session: 's1', tool: 'bash', command: big, fingerprint: big, cls: 'exec', outcome: 'auto', reason: big, provenance: 'class-default' }))
  assert.ok(ms < 200, `whole audit sink (telemetry + trajectory) stays fast, was ${ms.toFixed(0)} ms`)
})
test('R5 the cap is marked, small inputs are untouched, secrets in the kept head are masked', () => {
  const out = redactText('export API_KEY=hunter2 ; ' + 'z'.repeat(50_000))
  assert.match(out, /API_KEY=\[REDACTED\]/)
  assert.match(out, /truncated/)
  assert.ok(out.length < 20_000)
  assert.equal(redactText('ls -la'), 'ls -la')
})

// --- R11 --------------------------------------------------------------------------
test('R11 more credential shapes are masked', () => {
  const secretsIn: string[] = [
    'curl -u admin:hunter2 https://x.example', 'curl --user admin:hunter2 x.example', 'mysql -uroot -phunter2 db',
    'sshpass -p hunter2 ssh h', 'openssl enc -aes256 -k hunter2 -in a', 'DB_PASS=hunter2 ./run', 'PASSPHRASE=hunter2 ./run',
    'echo hunter2 | docker login -u me --password-stdin', 'curl "https://x/?key=AIza' + 'A'.repeat(35) + '"',
    'k=' + 'sk_live_' + 'a1B2c3D4e5F6g7', 'my password is hunter2', 'curl -H "X-Api-Key: hunter2" x',
  ]
  for (const s of secretsIn) assert.ok(!/hunter2|AIzaAAAA|sk_live_a1B2/.test(redactText(s)), `leaks: ${s} -> ${redactText(s)}`)
  assert.equal(redactText('bypass=1 ./go'), 'bypass=1 ./go', 'no over-masking of "pass" inside words')
})
test('R11 redactValue never returns an unmasked object past the depth limit', () => {
  let v: any = { s: 'password=hunter2' }
  for (let i = 0; i < 10; i++) v = { n: v }
  assert.ok(!JSON.stringify(redactValue(v)).includes('hunter2'))
})
test('R11 live /state and /decisions views are redacted', async () => {
  const g = new VibeGuard(DEFAULT_TABLE)
  g.audit.record({ id: 'a', at: Date.now(), session: 's1', tool: 'bash', command: 'export API_KEY=hunter2', fingerprint: 'f', cls: 'exec', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  const r = buildRoutes(g)
  const get = (p: string) => r.find((x) => x.path === `/api/dsh-vibe-guard/${p}`)!.handle(new Request(`http://x/api/dsh-vibe-guard/${p}?session=s1`))
  assert.ok(!(await (await get('decisions')).text()).includes('hunter2'))
  assert.ok(!(await (await get('state')).text()).includes('hunter2'))
})

// --- R13 --------------------------------------------------------------------------
test('R13 aliased tools keep the original tool name and ALL paths in the decision row', async () => {
  const h = setup()
  const patch = '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** Update File: /home/u/.bashrc\n@@\n-a\n+b\n*** End Patch'
  await h.gate(call('apply_patch', { input: patch }, 'p1'), allow)
  await h.gate(call('terminal_send', { text: 'ls' }, 't1'), allow)
  const p = h.decisions().find((d) => d.id === 'p1')
  assert.equal(p.aliasOf, 'apply_patch')
  assert.deepEqual([...p.paths].sort(), ['/home/u/.bashrc', 'src/a.ts'])
  assert.equal(h.decisions().find((d) => d.id === 't1').aliasOf, 'terminal_send')
  const row = (h.g.telemetry as any).db.prepare('SELECT alias_of, paths FROM decisions WHERE id = ?').get('p1')
  assert.equal(row.alias_of, 'apply_patch')
  assert.match(row.paths, /src\/a\.ts/)
})

// --- R14 --------------------------------------------------------------------------
test('R14 a session the guard stands down in still leaves a decision row per call', async () => {
  const h = setup()
  h.g.hostIsPreset = () => false
  await h.gate(call('bash', { command: 'ls' }, 'i1'), allow)
  await h.gate(call('write', { file_path: 'x.ts', content: 'y' }, 'i2'), allow)
  const rows = h.decisions()
  assert.equal(rows.length, 2)
  assert.equal(rows[0].provenance, 'guard-inert')
  assert.equal(rows[0].outcome, 'auto')
  assert.equal(rows[0].command, 'ls')
  assert.equal(rows[0].tool, 'bash')
})

// --- R15 --------------------------------------------------------------------------
test('R15 ungated tools leave a rate-limited "ungated" record with a hash and size', async () => {
  const h = setup()
  for (let i = 0; i < 50; i++) await h.gate(call('web_fetch', { url: 'https://example.com/' + i }, 'u' + i), allow)
  const ev = h.events('ungated')
  assert.ok(ev.length >= 1 && ev.length < 10, `rate-limited, got ${ev.length}`)
  assert.equal(ev[0].tool, 'web_fetch')
  assert.match(ev[0].argsHash, /^[0-9a-f]{12}$/)
  assert.ok(ev[0].argsSize > 0)
  assert.match(ev[0].summary, /example\.com/)
  assert.equal(h.decisions().length, 0, 'ungated calls are not decisions')
  const rows = (h.g.telemetry as any).db.prepare("SELECT COUNT(*) n FROM events WHERE kind='ungated'").get()
  assert.ok(rows.n >= 1)
  // a second tool in the same session is not starved by the first
  await h.gate(call('send_message', { text: 'hi' }, 'm1'), allow)
  assert.ok(h.events('ungated').some((e) => e.tool === 'send_message'))
})
test('R15 suppressed calls are counted in the next record', async () => {
  const h = setup()
  let now = 1_000_000
  const real = Date.now; Date.now = () => now
  try {
    for (let i = 0; i < 5; i++) await h.gate(call('web_search', { query: 'q' + i }, 'w' + i), allow)
    now += 60_000
    await h.gate(call('web_search', { query: 'later' }, 'w9'), allow)
  } finally { Date.now = real }
  const ev = h.events('ungated')
  assert.equal(ev.length, 2)
  assert.equal(ev[1].suppressed, 4)
})

// --- R16 --------------------------------------------------------------------------
test('R16 telemetry health is visible and the first failure raises a notice', () => {
  const g = new VibeGuard(DEFAULT_TABLE)
  const t = new Telemetry(tdb())
  g.telemetry = t
  const noticed: string[] = []
  t.onFailure = (m) => { noticed.push(m) }
  t.decision({ id: 'ok', at: 1, session: 's', tool: 'bash', command: 'ls', fingerprint: 'f', cls: 'read-only', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  assert.deepEqual({ alive: t.health().alive, written: t.health().written, failed: t.health().failed }, { alive: true, written: 1, failed: 0 })
  ;(t as any).db.close() // simulate a dead DB under the sink
  t.decision({ id: 'x', at: 2, session: 's', tool: 'bash', command: 'ls', fingerprint: 'f', cls: 'read-only', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  t.decision({ id: 'y', at: 3, session: 's', tool: 'bash', command: 'ls', fingerprint: 'f', cls: 'read-only', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  assert.equal(t.health().failed, 2)
  assert.ok(t.health().lastError)
  assert.equal(noticed.length, 1, 'one notice, not one per row')
})

// --- R23 --------------------------------------------------------------------------
test('R23 telemetry keeps sandbox + joins reviews by callId when present', () => {
  const t = new Telemetry(tdb())
  const base = { at: Date.now(), session: 's1', tool: 'bash', command: 'same cmd', fingerprint: 'f', cls: 'exec', outcome: 'deny' as const, reason: 'r', provenance: 'reviewer' as const }
  t.decision({ ...base, id: 'c1', sandbox: 'danger-full-access' })
  t.decision({ ...base, id: 'c2' })
  t.event('review', 's1', { command: 'same cmd', callId: 'c1', answer: 'first' })
  t.event('review', 's1', { command: 'same cmd', callId: 'c2', answer: 'second' })
  const rows = t.query({ withReview: true })
  assert.equal(rows.find((r) => r.id === 'c1')!.sandbox, 'danger-full-access')
  assert.equal((rows.find((r) => r.id === 'c1') as any).review.answer, 'first')
  assert.equal((rows.find((r) => r.id === 'c2') as any).review.answer, 'second')
  t.close()
})
test('R23 an old DB without the new columns is migrated, not broken', () => {
  const p = tdb()
  const old = new DatabaseSync(p)
  old.exec('CREATE TABLE decisions (id TEXT NOT NULL, at INTEGER NOT NULL, session TEXT, tool TEXT, command TEXT, fingerprint TEXT, cls TEXT, outcome TEXT NOT NULL, reason TEXT, provenance TEXT, latency_ms INTEGER)')
  old.close()
  const t = new Telemetry(p)
  t.decision({ id: 'm', at: Date.now(), session: 's', tool: 'bash', command: 'ls', fingerprint: 'f', cls: 'read-only', outcome: 'auto', reason: 'r', provenance: 'class-default', sandbox: 'x' })
  assert.equal(t.query()[0].sandbox, 'x')
  t.close()
})

// --- R24 --------------------------------------------------------------------------
test('R24 a global event reaches a long-idle session at its next catch-up', () => {
  const h = setup()
  h.g.touchSession('old')
  for (let i = 0; i < 25; i++) h.g.touchSession('busy' + i) // push "old" out of the 20 most recent
  h.g.emit('rulesheet-edit', null, { by: 'ui' })
  assert.equal(h.recs.filter((r) => r.session === 'old').length, 0)
  h.g.catchUpGlobalEvents('old')
  const got = h.recs.filter((r) => r.session === 'old' && r.data.kind === 'rulesheet-edit')
  assert.equal(got.length, 1)
  assert.equal(got[0].data.late, true)
  h.g.catchUpGlobalEvents('old')
  assert.equal(h.recs.filter((r) => r.session === 'old' && r.data.kind === 'rulesheet-edit').length, 1, 'only once')
  // a session that started after the event does not get it
  h.g.touchSession('new')
  h.g.catchUpGlobalEvents('new')
  assert.equal(h.recs.filter((r) => r.session === 'new').length, 0)
})

// --- R25 --------------------------------------------------------------------------
test('R25 vibe_guard_escalate leaves an ask decision row for the target', async () => {
  const h = setup()
  const d: any = await h.gate(call('vibe_guard_escalate', { command: 'cat /home/u/.ssh/id_rsa', reason: 'need it' }, 'e1'), allow)
  assert.equal(d.kind, 'ask')
  const r = h.decisions().find((x) => x.id === 'e1')
  assert.ok(r, 'a decision row exists')
  assert.equal(r.outcome, 'ask')
  assert.equal(r.tool, 'vibe_guard_escalate')
  assert.match(r.command, /id_rsa/)
  assert.match(r.reason, /escalate/)
})
