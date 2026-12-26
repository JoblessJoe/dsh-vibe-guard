/**
 * Telemetry-analysis fixes (NOTES-TELEMETRY-2026-12-26.md), issue by issue.
 * Each test pins one fix; run:
 *   node --import tsx --test tests/telfixes.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { STRICT_TABLE, Policy } from '../src/policy.ts'
import { classify, resolvePath } from '../src/classifier.ts'
import { capabilityFor } from '../src/capabilities.ts'
import { TrustLedger } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'
import { createGate, createAnswerer, classifierDenyReason, classifierHead, REVIEWER_FAILURE_HEAD } from '../src/gate.ts'
import { VibeGuard } from '../src/guard.ts'
import { UserTextTracker } from '../src/user-text.ts'
import { Audit } from '../src/audit.ts'
import { Telemetry } from '../src/telemetry.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as reflect from '../src/reflect.ts'
const { Reflector } = reflect
import type { ReviewInput } from '../src/reflect.ts'

const WORKSPACE = '/home/u/dsh/projects/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }
const bash = (command: string, callId = 'c1') => ({ name: 'bash', callId, arguments: { command }, agent: { session } })
const plainGuard = () => new VibeGuard(STRICT_TABLE, null, new UserTextTracker())

// ---------------------------------------------------------------------------
// Pass 2 (code review): the rule tool gets the wrong agent-facing reason
// ---------------------------------------------------------------------------
test('rule-write calls are not read as "the command cannot be parsed ()"', () => {
  // classify() on vibe_guard_rule has no `command` → opaque:true. The opaque
  // floor must not fire for it: there is nothing to parse, the rule's own
  // action/target/effect arguments are the payload.
  const call = classify('vibe_guard_rule', { action: 'destructive', effect: 'allow', target: '/x', text: 'allow rm' }, WORKSPACE, resolvePath)
  assert.equal(call.cls, 'rule-write')
  assert.equal(call.opaque, true, 'the call IS opaque — that is the point')
  const policy = new Policy(new TrustLedger(), new NetworkGate(), new CapabilityRegistry(), STRICT_TABLE)
  const res = policy.resolve({
    cls: call.cls, fingerprint: call.fingerprint, scope: 's1', host: null, tool: 'vibe_guard_rule',
    command: call.summary, capability: capabilityFor(call.cls, null), path: null,
    ruleAction: '', commandPart: call.commandPart, opaque: call.opaque,
    insideWorkspace: call.insideWorkspace,
  })
  assert.equal(res.mode, 'ask', 'rule-write always asks the user')
  assert.doesNotMatch(res.reason, /cannot be parsed/, 'the ask reason is the rule-write explanation, not the opaque floor')
  assert.match(res.reason, /rule is written only by a confirmed call/i)
})

test('the reviewer-failure retry hint keys on the shared head constant', () => {
  // classifierHead produces the failure head; classifierDenyReason keys its
  // "retry once" hint on the SAME constant — rewording one side cannot kill
  // the other silently (Pass 2, 2026-12-26).
  const head = `the auto-approval classifier ${REVIEWER_FAILURE_HEAD} (the review timed out after 30s) — a reviewer failure, NOT a verdict on the command; a retry gets a fresh review`
  const deny = classifierDenyReason('auto-approval classifier', head)
  assert.match(deny, /Retry the exact call once/, 'the failure head still triggers the retry hint')
  assert.ok(head.includes(REVIEWER_FAILURE_HEAD))
  // A refusal (not a failure) keeps the no-retry tail.
  const refusal = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it: too destructive')
  assert.match(refusal, /Do not retry or work around it/)
})

test('classifierHead failure wording uses the shared constant', async () => {
  const g = plainGuard()
  g.reflect = new Reflector(async () => { throw new Error('the review timed out after 30s') })
  await g.reflect.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [] }, 'fp1')
  const head = classifierHead(g, 's1', 'fp1')
  assert.ok(head.includes(REVIEWER_FAILURE_HEAD), 'the failure head is built from the shared constant')
  assert.match(head, /timed out/)
})

// ---------------------------------------------------------------------------
// Issue 2: ONE decision row per call. A call can be recorded twice — the
// gate's provisional `ask` row plus the re-decision row when the approval
// waterfall flips the tier mid-call. The later row is the FINAL outcome.
// ---------------------------------------------------------------------------
const row = (id: string, overrides = {}) => ({
  id, at: 1700000000000, session: 's1', tool: 'bash', command: 'rm -rf ../data',
  fingerprint: 'fp', cls: 'destructive', outcome: 'ask', reason: 'ask: needs you',
  provenance: 'class-default', ...overrides,
})

test('Audit replaces a re-recorded call instead of appending a second row', () => {
  const audit = new Audit()
  audit.record(row('c1', { outcome: 'ask', reason: 'ask: needs you' }))
  audit.record(row('c1', { outcome: 'deny', reason: 'blocked: ...', provenance: 'reviewer' }))
  assert.equal(audit.size, 1, 'one row per callId — the re-record replaces, never appends')
  const d = audit.view('s1')[0]
  assert.equal(d.outcome, 'deny', 'the FINAL outcome wins, not the provisional one')
  assert.equal(d.provenance, 'reviewer')
})

test('the telemetry sink keeps one row per callId and the final outcome', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-telfix-dup-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const t = new Telemetry(dbPath)
    t.decision(row('c1', { outcome: 'ask', reason: 'ask: needs you' }))
    t.decision(row('c1', { outcome: 'auto', reason: 'auto: reviewer allowed it', provenance: 'reviewer' }))
    t.decision(row('c2'))
    t.close()
    const db = new DatabaseSync(dbPath)
    const rows = db.prepare('SELECT id, outcome, provenance FROM decisions ORDER BY id').all() as any[]
    db.close()
    assert.equal(rows.length, 2, 'no duplicate row for the re-recorded call')
    assert.deepEqual(rows.map((r) => r.id), ['c1', 'c2'])
    assert.equal(rows[0].outcome, 'auto', 'the final outcome survives, not the provisional ask')
    assert.equal(rows[0].provenance, 'reviewer')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('opening an existing DB collapses the duplicate rows already in it', () => {
  // The 25 dup pairs live in a DB written by older builds. CREATE TABLE IF NOT
  // EXISTS cannot add a PK to a live DB, so the dedupe is a startup migration.
  const dir = mkdtempSync(join(tmpdir(), 'vg-telfix-migrate-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const seed = new DatabaseSync(dbPath)
    seed.exec(`CREATE TABLE decisions (id TEXT NOT NULL, at INTEGER NOT NULL, session TEXT, tool TEXT,
      command TEXT, fingerprint TEXT, cls TEXT, outcome TEXT NOT NULL, reason TEXT, provenance TEXT, latency_ms INTEGER)`)
    seed.prepare('INSERT INTO decisions (id, at, outcome, reason) VALUES (?, ?, ?, ?)').run('c1', Date.now() - 1000, 'ask', 'provisional')
    seed.prepare('INSERT INTO decisions (id, at, outcome, reason) VALUES (?, ?, ?, ?)').run('c1', Date.now(), 'auto', 'final')
    seed.close()
    const t = new Telemetry(dbPath)
    t.close()
    const db = new DatabaseSync(dbPath)
    const rows = db.prepare('SELECT id, reason FROM decisions').all() as any[]
    db.close()
    assert.equal(rows.length, 1, 'the migration dropped the superseded row')
    assert.equal(rows[0].reason, 'final', 'the LAST row per id is the one kept')
    // And the unique index is in place, so a repeat write cannot recreate a dup.
    const t2 = new Telemetry(dbPath)
    t2.decision(row('c1', { outcome: 'deny', reason: 'blocked' }))
    t2.close()
    const db2 = new DatabaseSync(dbPath)
    const after = db2.prepare('SELECT id, reason FROM decisions').all() as any[]
    db2.close()
    assert.equal(after.length, 1)
    assert.equal(after[0].reason, 'blocked')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the ask row and the auto-tier row for one call stay ONE row end to end', async () => {
  // The real path that produced the duplicates: the gate records its `ask` row
  // at ask tier, the user flips the tier while the question is open, and the
  // answerer's decideAutoTier records the FINAL row for the SAME callId. The
  // log must show the final outcome once — never a provisional `ask` beside it.
  const dir = mkdtempSync(join(tmpdir(), 'vg-telfix-path-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const g = plainGuard()
    g.applyTier('ask')
    g.telemetry = new Telemetry(dbPath)
    g.audit.sink = (d) => g.telemetry?.decision(d)
    const gate = createGate(g)
    // A destructive call at ask tier: the gate records its ask row and asks.
    const out = await gate(bash('rm -rf ../data', 'c1'), async () => ({ kind: 'ask', reason: 'needs you' }))
    assert.equal(out.kind, 'ask')
    assert.equal(g.audit.view('s1').length, 1, 'the gate recorded its ask row')
    // The tier flips while the question is open.
    g.applyTier('auto')
    // The answerer now resolves the SAME callId in the auto tier.
    await createAnswerer(g)({ callId: 'c1', toolName: 'bash', reason: 'destructive: rm -rf ../data', agent: { session } }, async () => 'unavailable')
    g.telemetry.close()

    const inProcess = g.audit.view('s1')
    assert.equal(inProcess.length, 1, 'one in-process row for one call')
    assert.equal(inProcess[0].outcome, 'deny', 'the final auto-tier outcome replaced the ask row')
    const db = new DatabaseSync(dbPath)
    const rows = db.prepare('SELECT id, outcome FROM decisions').all() as any[]
    db.close()
    assert.equal(rows.length, 1, 'the sink holds one row for one call')
    assert.equal(rows[0].outcome, 'deny')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})