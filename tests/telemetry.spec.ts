/**
 * Telemetry sink tests: persistence round-trip, file mode, and the fail-safe
 * contract (a broken DB must never throw into the decision path).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Telemetry } from '../src/telemetry/telemetry.ts'
import { Audit } from '../src/audit.ts'

function decision(overrides = {}) {
  return {
    id: 'd1', at: 1700000000000, session: 's1', tool: 'bash', command: 'ls -la',
    fingerprint: 'fp:ls', cls: 'read-only', outcome: 'auto', reason: 'read-only',
    provenance: 'class-default', ...overrides,
  }
}

test('telemetry persists decisions and events, read back exactly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-telemetry-'))
  try {
    const dbPath = join(dir, 'nested', 'telemetry.sqlite')
    const t = new Telemetry(dbPath)
    t.decision(decision({ latencyMs: 1.6 }))
    t.decision(decision({ id: 'd2', outcome: 'deny', cls: 'secrets', provenance: 'deny-tier' }))
    t.event('tier-change', 's1', { from: 'ask', to: 'auto' })
    t.close()

    const db = new DatabaseSync(dbPath)
    const decisions = db.prepare('SELECT * FROM decisions ORDER BY id').all() as any[]
    assert.equal(decisions.length, 2)
    assert.equal(decisions[0].id, 'd1')
    assert.equal(decisions[0].latency_ms, 2, 'latency rounds to whole ms')
    assert.equal(decisions[1].outcome, 'deny')
    assert.equal(decisions[1].provenance, 'deny-tier')
    const events = db.prepare('SELECT * FROM events').all() as any[]
    assert.equal(events.length, 1)
    assert.equal(events[0].kind, 'tier-change')
    assert.deepEqual(JSON.parse(events[0].detail), { from: 'ask', to: 'auto' })
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('telemetry DB file is created 0600', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-telemetry-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const t = new Telemetry(dbPath)
    t.close()
    const mode = statSync(dbPath).mode & 0o777
    assert.equal(mode, 0o600)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('telemetry is fail-safe: unwritable path never throws', () => {
  // A path whose parent is a regular FILE fails fast (ENOTDIR). Never use /proc
  // here: mkdirSync against /proc blocks in the kernel.
  const dir = mkdtempSync(join(tmpdir(), 'vg-telemetry-'))
  try {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, '')
    const t = new Telemetry(join(blocker, 'telemetry.sqlite'))
    t.decision(decision())
    t.event('startup', null, {})
    t.close()
    // And decisions still flow through the audit sink without error.
    const audit = new Audit()
    audit.sink = (d) => t.decision(d)
    audit.record(decision())
    assert.equal(audit.size, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('audit sink receives every decision, latency included', () => {
  const audit = new Audit()
  const seen: Array<any> = []
  audit.sink = (d) => seen.push(d)
  audit.record(decision({ latencyMs: 3 }))
  audit.record(decision({ id: 'd2' }))
  assert.equal(seen.length, 2)
  assert.equal(seen[0].latencyMs, 3)
  assert.equal(seen[1].id, 'd2')
})

test('a throwing sink never breaks audit.record', () => {
  const audit = new Audit()
  audit.sink = () => { throw new Error('boom') }
  const d = audit.record(decision())
  assert.equal(d.id, 'd1')
  assert.equal(audit.size, 1)
})

test('retention drops rows older than the window at startup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vg-retention-'))
  try {
    const dbPath = join(dir, 'telemetry.sqlite')
    const t1 = new Telemetry(dbPath)
    const old = Date.now() - 40 * 24 * 60 * 60 * 1000
    t1.decision(decision({ id: 'old', at: old }))
    t1.decision(decision({ id: 'new', at: Date.now() }))
    t1.close()
    // Reopen with the default 30-day window: the 40-day-old row is dropped.
    const t2 = new Telemetry(dbPath)
    const db = new DatabaseSync(dbPath)
    const ids = (db.prepare('SELECT id FROM decisions').all() as any[]).map((r) => r.id)
    db.close() // an open node:sqlite handle keeps node:test alive
    assert.deepEqual(ids.sort(), ['new'], 'the old row is pruned, the fresh one stays')
    t2.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
