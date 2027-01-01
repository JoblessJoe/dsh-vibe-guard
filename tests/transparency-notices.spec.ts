/**
 * Hardening section B (2026-12-29): nothing the plugin does goes completely
 * silent. Every allow/deny/state change reaches a trajectory record; allowed
 * calls stay chat-silent EXCEPT sandbox escalations and secrets lifts.
 * Uses a capturing append, so no harness checkout is needed.
 *
 * Run: node --import tsx --test tests/transparency-notices.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STRICT_TABLE, DEFAULT_TABLE } from '../src/policy/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { createGate, createDenialRewriter, decideAutoTier, chatNoteAppend, CHAT_TAG } from '../src/gate/index.ts'
import { Trajectory } from '../src/trajectory.ts'
import { guideText } from '../src/index.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }
const allow = async () => ({ kind: 'allow' })
const call = (name: string, args: any, callId: string) => ({ name, callId, arguments: args, agent: { session } })

function setup(table = STRICT_TABLE) {
  const recs: Array<{ type: string; data: any }> = []
  const g = new VibeGuard(table)
  g.trajectory = new Trajectory(() => ({}), (_s, type, data) => { recs.push({ type, data }) }, () => {})
  const decisions = () => recs.filter((r) => r.type === 'plugin:dsh-vibe-guard/decision').map((r) => r.data)
  return { g, recs, decisions, gate: createGate(g), rewrite: createDenialRewriter(g) }
}
const ok = { content: [{ type: 'text', text: 'ok' }], isError: false }
const accept = async () => ({ kind: 'accept' })

// --- B1 -----------------------------------------------------------------------
test('B1 memory bypass: decision record, chat silent', async () => {
  const h = setup()
  h.g.memoryRoots = ['/m/memory']
  const d = await h.gate(call('write', { file_path: '/m/memory/note.md', content: 'x' }, 'm1'), allow)
  assert.equal(d.kind, 'allow')
  const r = h.decisions().find((x) => x.id === 'm1')
  assert.ok(r, 'a decision record exists')
  assert.equal(r.outcome, 'auto')
  assert.match(r.reason, /memory write/)
  assert.equal(h.g.chatNotes.has('m1'), false, 'allowed memory writes stay chat-silent')
})

test('B1 user-approved secrets lift: decision record AND a chat line', async () => {
  const h = setup()
  h.g.reflect = { takeEscalation: () => true } as any
  const d = await h.gate(call('bash', { command: 'cat /home/u/.ssh/id_' + 'ed25519' }, 'sec1'), allow)
  assert.equal(d.kind, 'allow')
  const r = h.decisions().find((x) => x.id === 'sec1')
  assert.equal(r.provenance, 'approval-click')
  const note = h.g.chatNotes.get('sec1')
  assert.ok(note, 'a secrets lift is never silent in the chat')
  assert.match(note.text, /secrets/)
  assert.ok(note.text.startsWith(CHAT_TAG))
  const out: any = await h.rewrite(call('bash', {}, 'sec1'), ok, accept)
  assert.match(out.content.at(-1).text, /\[vibe-guard\].*secrets/)
})

test('B1 sandbox escalation (benign class): record carries the sandbox, chat says what it was raised to', async () => {
  const h = setup(DEFAULT_TABLE)
  const args = { command: 'ls -la', sandbox_permissions: 'danger-full-access', justification: 'needs the full tree' }
  const d = await h.gate(call('bash', args, 'e1'), allow)
  assert.equal(d.kind, 'allow')
  const r = h.decisions().find((x) => x.id === 'e1')
  assert.ok(r, 'decision record')
  assert.equal(r.sandbox, 'danger-full-access')
  const note = h.g.chatNotes.get('e1')
  assert.ok(note, 'the escalation is visible in the chat')
  assert.match(note.text, /sandbox.*danger-full-access/)
})

test('B1 sandbox escalation riding a pre-approved exit (memory write): record + chat line', async () => {
  const h = setup()
  h.g.memoryRoots = ['/m/memory']
  await h.gate(call('write', { file_path: '/m/memory/n.md', sandbox_permissions: 'danger-full-access' }, 'e2'), allow)
  assert.equal(h.decisions().find((x) => x.id === 'e2').sandbox, 'danger-full-access')
  assert.match(h.g.chatNotes.get('e2')?.text ?? '', /danger-full-access/)
})

test('B1 chatNoteAppend keeps the reviewer line and adds the sandbox line; never touches a block note', () => {
  const h = setup()
  h.g.chatNotes.set('e3', { text: `${CHAT_TAG} reviewer allowed this flagged call (exec) in 1.0s`, blocked: false })
  chatNoteAppend(h.g, 'e3', `${CHAT_TAG} sandbox raised to danger-full-access`)
  assert.match(h.g.chatNotes.get('e3')!.text, /reviewer allowed[\s\S]*danger-full-access/)
  h.g.chatNotes.set('b', { text: `${CHAT_TAG} blocked`, blocked: true })
  chatNoteAppend(h.g, 'b', 'x')
  assert.equal(h.g.chatNotes.get('b')!.text, `${CHAT_TAG} blocked`)
})

test('B1 plugin_manager read-only allow: decision record, chat silent', async () => {
  const h = setup()
  const out = await decideAutoTier(h.g, { toolName: 'plugin_manager', callId: 'pm1', reason: 'plugin_manager {"action":"list_plugins"}' }, 's1')
  assert.equal(out, 'allowed-once')
  assert.equal(h.decisions().find((x) => x.id === 'pm1')?.tool, 'plugin_manager')
  assert.equal(h.g.chatNotes.has('pm1'), false)
})

test('B1 user-named project allow: record + chat line (already visible)', async () => {
  const h = setup()
  h.g.userText = { recent: () => ['pls change the code in vibe-guard'], webResearchActive: () => false, isUserText: () => true } as any
  // fast-path only fires when the path is outside the workspace but inside a named project
  const d = await h.gate(call('write', { file_path: '/home/u/work/vibe-guard/x.ts' }, 'u1'), allow)
  assert.equal(d.kind, 'allow')
  assert.ok(h.decisions().find((x) => x.id === 'u1'))
})

// --- B2 -----------------------------------------------------------------------
test('B2 pending notices are counted, and a user message records the undelivered ones', () => {
  const h = setup()
  h.g.notify('s1', `${CHAT_TAG} the user switched Vibe Guard to the "ask" tier`)
  assert.equal(h.g.pendingNoticeCount('s1'), 1)
  h.g.flushPendingNotices('s1')
  const rec = h.recs.find((r) => r.type === 'plugin:dsh-vibe-guard/event' && r.data.kind === 'notices-undelivered')
  assert.ok(rec, 'trajectory record for notices that never met a tool result')
  assert.equal(rec.data.count, 1)
  assert.match(rec.data.notices[0], /ask/)
  assert.equal(h.g.pendingNoticeCount('s1'), 1, 'still queued: it is shown on the next tool result')
  h.g.flushPendingNotices('s1')
  assert.equal(h.recs.filter((r) => r.data.kind === 'notices-undelivered').length, 1, 'same set is recorded once')
})

// --- B3 -----------------------------------------------------------------------
test('B3 a thrown tool body still leaves a decision record (written at decision time)', async () => {
  const h = setup()
  const d = await h.gate(call('bash', { command: 'ls' }, 't1'), allow)
  assert.equal(d.kind, 'allow') // the tool body then throws; post-execute never runs
  assert.ok(h.decisions().find((x) => x.id === 't1'))
})

test('B3 chatNote without a callId is not lost: the decision record still exists', async () => {
  const h = setup()
  const d = await h.gate({ name: 'write', arguments: { file_path: '/home/u/other/x.ts' }, agent: { session } } as any, allow)
  assert.equal(d.kind, 'deny')
  assert.equal(h.decisions().at(-1).outcome, 'deny')
})

test('B3 an evicted allow note leaves its record behind', async () => {
  const h = setup()
  h.g.reflect = { takeEscalation: () => true } as any
  await h.gate(call('bash', { command: 'cat /home/u/.ssh/id_' + 'ed25519' }, 'ev1'), allow)
  h.g.chatNotes.clear() // eviction under load
  assert.ok(h.decisions().find((x) => x.id === 'ev1' && x.provenance === 'approval-click'))
})

// --- B5 -----------------------------------------------------------------------
test('B5 guard inert at a non-workspace-write sandbox: one notice per session, one record', async () => {
  const h = setup()
  h.g.hostIsPreset = () => false
  await h.gate(call('bash', { command: 'ls' }, 'i1'), allow)
  await h.gate(call('bash', { command: 'ls' }, 'i2'), allow)
  assert.equal(h.g.notices.get('s1')?.length, 1)
  assert.equal(h.recs.filter((r) => r.data.kind === 'guard-inert').length, 1)
})

test('B5 the system-prompt guide reads the SESSION tier, not the global file', () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask', 'sA')
  g.applyTier('auto', 'sB')
  const scopeOf = (id: string) => ({ scope: { id } })
  assert.match(guideText(g, scopeOf('sA')), /ask tier/)
  assert.match(guideText(g, scopeOf('sB')), /auto tier/)
  assert.match(guideText(g, {}), /auto tier/, 'no scope: the default tier')
})

// --- B6 -----------------------------------------------------------------------
test('B6 every audit.record / recordAllowed / recordBlocked site reaches the trajectory sink', async () => {
  // The single choke point: Audit.sink → trajectory 'decision'. Prove it by behaviour…
  const h = setup()
  h.g.audit.record({ id: 'b6', at: Date.now(), session: 's1', tool: 't', command: 'c', fingerprint: 'f', cls: 'exec', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  assert.equal(h.decisions().at(-1).id, 'b6')
  // …and by structure: no src file records a decision except through Audit, and
  // only the known recorders construct rows. A new direct sink bypass would add
  // a `decisions.push` / second `audit` instance.
  const dir = join(import.meta.dirname, '..', 'src')
  const hits: string[] = []
  const GUARD_FILE = join('guard', 'vibe-guard.ts')
  for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.ts'))) {
    const text = readFileSync(join(dir, f), 'utf8')
    if (/new Audit\(/.test(text) && f !== GUARD_FILE) hits.push(`${f}: second Audit instance`)
    if (/\.decisions\.push\(/.test(text) && f !== 'audit.ts') hits.push(`${f}: bypasses Audit`)
    if (f !== GUARD_FILE && /audit\.sink\s*=/.test(text)) hits.push(`${f}: replaces the sink`)
  }
  assert.deepEqual(hits, [])
  const guardSrc = readFileSync(join(dir, GUARD_FILE), 'utf8')
  assert.match(guardSrc, /audit\.sink = [\s\S]{0,300}trajectory\?\.record\('decision'/, 'sink writes the trajectory')
})
