/**
 * Telemetry-analysis fixes (NOTES-TELEMETRY-2026-12-26.md), issue by issue.
 * Each test pins one fix; run:
 *   node --import tsx --test tests/telemetry-analysis-fixes.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { STRICT_TABLE, Policy } from '../src/policy/index.ts'
import { classify, resolvePath } from '../src/classifier/index.ts'
import { capabilityFor } from '../src/capabilities.ts'
import { TrustLedger } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'
import { createGate, createAnswerer, classifierDenyReason, classifierHead, REVIEWER_FAILURE_HEAD, justifyToolCall } from '../src/gate/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { UserTextTracker } from '../src/user-text.ts'
import { Audit } from '../src/audit.ts'
import { Telemetry } from '../src/telemetry/telemetry.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import * as reflect from '../src/reflect/index.ts'
const { Reflector } = reflect
import type { ReviewInput } from '../src/reflect/index.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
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

// ---------------------------------------------------------------------------
// Issue 4: the maxPerSession cap leaked via sweep — telemetry saw 3 sessions
// log 64/52/50 reviews against a cap of 50. The cap check used to pass every
// concurrent call (the counter only moved when a review COMPLETED); the slot
// is now SPENT at check time, synchronously.
// ---------------------------------------------------------------------------
test('issue 4: N simultaneous reviews of one scope cannot exceed the cap', async () => {
  // The TOCTOU itself: all six calls pass the check before the first review
  // finishes, so the reviewer must still run at most maxPerSession times.
  let release!: () => void
  const held = new Promise<void>((res) => { release = res })
  let started = 0
  const r = new Reflector(async () => { started++; await held; return 'allow' }, 3, 3)
  const input = (fp: string) => ({ scope: 's1', command: `cmd-${fp}`, cls: 'exec', reason: '', userMessages: [] }) as ReviewInput
  // Built synchronously: every call reaches its check before the first await.
  const six = Array.from({ length: 6 }, (_, i) => r.justify(input(`fp${i}`), `fp${i}`))
  release()
  const verdicts = await Promise.all(six)
  assert.equal(started, 3, 'the reviewer ran exactly maxPerSession times, not 6')
  assert.equal(verdicts.filter((v) => v === 'allow').length, 3)
  assert.equal(verdicts.filter((v) => v === 'ask').length, 3, 'short-circuited calls get ask WITHOUT a review')
  assert.equal(r.autoReviewAllowed('s1'), false)
})

test('issue 4: failed reviews keep their slot — failures count toward the cap', async () => {
  let started = 0
  const r = new Reflector(async () => { started++; throw new Error('reviewer down') }, 10, 2)
  const input = { scope: 's1', command: 'x', cls: 'exec', reason: '', userMessages: [] } as ReviewInput
  assert.equal(await r.justify(input, 'a'), 'ask', 'a failed review reads as ask')
  assert.equal(await r.justify(input, 'b'), 'ask')
  assert.equal(started, 2)
  assert.equal(await r.justify(input, 'c'), 'ask', 'the cap is tripped')
  assert.equal(started, 2, 'the third call never reached the reviewer')
  assert.equal(r.autoReviewAllowed('s1'), false)
  assert.match(r.unavailableReason('s1') ?? '', /2-review limit/)
})

test('issue 4: reserve spends, release rolls back, a settled review does not double-count', async () => {
  const r = new Reflector(async () => 'allow', 3, 2)
  assert.equal(r.reserve('s'), true)
  assert.equal(r.reserve('s'), true)
  assert.equal(r.reserve('s'), false, 'the cap is spent at check time')
  r.release('s') // a review that never ran gives its slot back
  assert.equal(r.reserve('s'), true)
  assert.equal(r.reserve('s'), false)
  assert.match(r.unavailableReason('s') ?? '', /2-review limit/)

  // A pre-reserved justify (the gate reserves, then calls) must not spend twice.
  const r2 = new Reflector(async () => 'allow', 3, 2)
  assert.equal(r2.reserve('s'), true)
  const input = { scope: 's', command: 'x', cls: 'exec', reason: '', userMessages: [] } as ReviewInput
  assert.equal(await r2.justify(input, 'fp', undefined, undefined, true), 'allow')
  assert.equal(r2.reserve('s'), true, 'the settled review left exactly ONE slot spent')
  assert.equal(r2.reserve('s'), false)
})

test('issue 4: a tripped cap is recorded as a review-cap telemetry event', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-telfix-cap-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const g = plainGuard()
    g.reflect = new Reflector(async () => 'ask', 3, 1) // ONE review per session
    g.autoReview = { enabled: true, classes: new Set(['destructive']) }
    g.applyTier('auto')
    g.telemetry = new Telemetry(dbPath)
    const gate = createGate(g)
    // The first flagged call spends the only slot (ask verdict → auto-tier deny).
    const first = await gate(bash('rm -rf ../data', 'c1'), async () => ({ kind: 'deny', reason: 'terminal' }))
    assert.equal(first.kind, 'deny')
    // A second, DISTINCT flagged call cannot review: the cap tripped at check time.
    const second = await gate(bash('rm -rf ../other', 'c2'), async () => ({ kind: 'deny', reason: 'terminal' }))
    assert.equal(second.kind, 'deny')
    assert.match(second.reason ?? '', /limit/, 'the agent-facing deny names the tripped cap')
    g.telemetry.close()
    const db = new DatabaseSync(dbPath)
    const caps = db.prepare("SELECT detail FROM events WHERE kind = 'review-cap'").all() as any[]
    db.close()
    assert.equal(caps.length, 1, 'exactly one review-cap row for the tripped cap')
    assert.match(String(caps[0].detail), /review limit/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// MED-5: a sampled-out call used to get the WRONG story — the agent text said
// "the deterministic policy refused it" while the chat note said the reviewer
// skipped it, and no telemetry row named the skip. Now: a distinct agent-facing
// reason + a review-sampled-out event. A tripped cap/failure streak still wins
// the story (a session that is off is off for every call).
// ---------------------------------------------------------------------------
test('MED-5: a sampled-out call names the skip in its deny text and logs review-sampled-out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-telfix-sample-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const g = plainGuard()
    // sampleRate 0: the frequency knob never reviews. The reviewer itself must
    // never run — that is what "sampled out" means.
    let reviewerCalls = 0
    g.reflect = new Reflector(async () => { reviewerCalls++; return 'ask' }, 3, 50, undefined, 0)
    g.autoReview = { enabled: true, classes: new Set(['destructive']) }
    g.applyTier('auto')
    g.telemetry = new Telemetry(dbPath)
    const gate = createGate(g)
    const out = await gate(bash('rm -rf ../data', 'c1'), async () => ({ kind: 'deny', reason: 'terminal' }))
    assert.equal(out.kind, 'deny', 'a sampled-out flagged call still blocks at the auto tier')
    assert.equal(reviewerCalls, 0, 'no reviewer call was made')
    assert.match(out.reason ?? '', /sampled out/, 'the deny text names the frequency decision, not a refusal')
    assert.match(out.reason ?? '', /0%/, 'the deny text quotes the configured rate')
    assert.doesNotMatch(out.reason ?? '', /deterministic policy refused/, 'the wrong story is gone')
    g.telemetry.close()
    const db = new DatabaseSync(dbPath)
    const rows = db.prepare("SELECT detail FROM events WHERE kind = 'review-sampled-out'").all() as any[]
    const caps = db.prepare("SELECT detail FROM events WHERE kind = 'review-cap'").all() as any[]
    db.close()
    assert.equal(rows.length, 1, 'the skip is recorded')
    assert.match(String(rows[0].detail), /sampled out/)
    assert.equal(caps.length, 0, 'a plain skip is NOT a cap trip')
    // unavailableReason reports the backstops first: a session at the cap is
    // "off" even for a call the knob would have reviewed.
    const r2 = new Reflector(async () => 'ask', 3, 1, undefined, 0)
    r2.reserve('s') // spends the single slot
    assert.match(r2.unavailableReason('s') ?? '', /review limit/, 'the cap wins the story')
    assert.match(r2.unavailableReason('s', true) ?? '', /review limit/, 'sampledOut cannot mask a tripped cap')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// Issue 3: the rulesheet's "never delete data" line read as covering the
// agent's OWN store, so a telemetry/audit prune looked like user-data purge.
// Fix: name the own store once (OWN_STORE) and narrow the deny to USER data.
// Deliberately NOT a hard allow of any path — the deterministic floors keep
// gating the call; these lines only shape the reviewer's standing intent.
// ---------------------------------------------------------------------------
test('issue 3: the built-in rules name the own store and narrow purge to USER data', () => {
  const { BUILTIN_RULES } = reflect
  // The environment line defines the own store once, in the reviewer's prompt.
  const envLine = BUILTIN_RULES.environment.find((l) => l.includes("agent's own store"))
  assert.ok(envLine !== undefined, 'an own-store environment line exists')
  assert.match(envLine ?? '', /telemetry/)
  assert.match(envLine ?? '', /audit logs/)
  assert.match(envLine ?? '', /pruning, compacting, and rotating it is pre-approved/)
  // The purge deny now excludes the own store explicitly — one definition,
  // referenced by both lines, so a reword cannot desync them silently.
  const purgeDeny = BUILTIN_RULES.deny.find((l) => /purge only on the user's explicit request/.test(l))
  assert.ok(purgeDeny !== undefined, 'the purge deny line still exists')
  assert.match(purgeDeny ?? '', /USER's configs/)
  assert.match(purgeDeny ?? '', /excludes the agent's own store/)
  // The phrase is ONE named definition referenced by three lines (issue 3's
  // whole point): the own-store env line, the workspace-write exception, the
  // narrowed deny.
  const ownStoreMentions = [...BUILTIN_RULES.deny, ...BUILTIN_RULES.environment]
    .filter((l) => l.includes("the agent's own store")).length
  assert.equal(ownStoreMentions, 3, 'the deny line and both environment lines reference the same definition')
  // No hard-allow snuck in: the 2026-12-28 researched floor (universal minimum
  // across Claude Code/Cline/Codex/Windsurf/OWASP) has 3 allow lines — memory
  // (BUG-35, unremovable), read-only inspection, lockfile install+build/test.
  // The personal-style allow lines moved to the project rulesheets. The
  // deterministic floors still gate own-store calls like any other.
  assert.equal(BUILTIN_RULES.allow.length, 3)
  assert.match(BUILTIN_RULES.allow[0] ?? '', /memory files is ALWAYS allowed/)
  assert.ok(!BUILTIN_RULES.allow.some((l) => /purge|own store|telemetry/i.test(l)))
  // The merge keeps both lines over a user's config (BUG-60 regression guard).
  const merged = reflect.mergedRulesheet({ deny: ['my own deny'] })
  assert.ok(merged.environment.includes(envLine!))
  assert.ok(merged.deny.includes(purgeDeny!))
})

// ---------------------------------------------------------------------------
// MED-4: vibe_guard_justify must respect the session cap and the gate's scope
// key. The handler is extracted (justifyToolCall) so this drives the real tool
// path: the review goes through Reflector.justify WITHOUT a pre-reserved slot,
// so the cap counts manual justify calls, and the scope fallback matches the
// gate's ('session:anonymous', not the never-used 'current').
// ---------------------------------------------------------------------------
test('MED-4: vibe_guard_justify respects the session cap and the gate scope key', async () => {
  const g = plainGuard()
  const seenScopes: string[] = []
  let reviewerCalls = 0
  g.reflect = new Reflector(async (input: ReviewInput) => {
    reviewerCalls++
    seenScopes.push(input.scope)
    return 'ask'
  }, 3, 1) // ONE review per session
  g.applyTier('auto')
  const exec = { agent: { session }, signal: undefined }
  // First call: spends the only slot, reviewer runs. In the auto tier an ask
  // verdict surfaces to the agent as `refused` (justifyOutcome).
  const first = await justifyToolCall(g, { command: 'rm -rf ../data', reason: 'cleanup' }, exec)
  assert.equal(reviewerCalls, 1, 'the first manual justify reached the reviewer')
  assert.equal(first.verdict, 'refused')
  // Second call: the cap is tripped — short-circuit WITHOUT touching the reviewer.
  const second = await justifyToolCall(g, { command: 'rm -rf ../other', reason: 'more cleanup' }, exec)
  assert.equal(reviewerCalls, 1, 'the second manual justify never reached the reviewer')
  assert.equal(second.verdict, 'refused', 'a tripped cap reads as refused in the auto tier')
  assert.match(String(g.reflect.unavailableReason('s1')), /^the 1-review limit for this session was reached/)
  // No session id → the gate's key, not the never-used 'current'.
  const anon = await justifyToolCall(g, { command: 'ls', reason: '' }, { agent: {}, signal: undefined })
  assert.equal(anon.verdict, 'refused')
  assert.equal(reviewerCalls, 2, 'the anonymous-scope call spent its own slot')
  assert.equal(seenScopes[1], 'session:anonymous', 'the fallback key is the one the gate uses')
})