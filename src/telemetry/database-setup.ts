import { chmodSync } from 'node:fs'
import { logWarn } from '../log.ts'

/**
 * Prepare a freshly opened telemetry database: pragmas, tables, migrations,
 * file permissions and the retention sweep. Each optional step is best effort
 * and logs instead of throwing.
 */
export function openDatabase(db: any, dbPath: string, retentionDays: number): void {
  db.exec('PRAGMA journal_mode = WAL;')
  // B9: two dsh processes sharing the DB must not kill the sink with
  // SQLITE_BUSY on the first concurrent write.
  db.exec('PRAGMA busy_timeout = 2000;')
  createTables(db)
  migrate(db)
  lockDownFiles(dbPath)
  dropOldRows(db, retentionDays)
}

function createTables(db: any): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS decisions (
      id          TEXT NOT NULL,
      at          INTEGER NOT NULL,
      session     TEXT,
      tool        TEXT,
      command     TEXT,
      fingerprint TEXT,
      cls         TEXT,
      outcome     TEXT NOT NULL,
      reason      TEXT,
      provenance  TEXT,
      latency_ms  INTEGER,
      sandbox     TEXT,
      alias_of    TEXT,
      paths       TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
      at      INTEGER NOT NULL,
      kind    TEXT NOT NULL,
      session TEXT,
      detail  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_decisions_at ON decisions (at);
    CREATE INDEX IF NOT EXISTS idx_decisions_outcome ON decisions (outcome);
    CREATE INDEX IF NOT EXISTS idx_decisions_cls ON decisions (cls);
    CREATE INDEX IF NOT EXISTS idx_events_at ON events (at);
    CREATE INDEX IF NOT EXISTS idx_events_kind ON events (kind);
  `)
}

/**
 * Issue 2 (telemetry analysis 2026-12-26): one call, one row. decisions.id
 * IS the harness callId, but a call could be recorded twice — the gate's
 * `ask` row plus the auto-tier decision row for the same callId when the
 * tier flipped mid-call (ask at gate time, auto at answer time). CREATE
 * TABLE IF NOT EXISTS cannot add a PK to a live DB, so the dedupe is a
 * migration step: drop all but the LAST row per id (the final outcome),
 * then a unique index makes it self-enforcing from here on.
 * R23: columns added after the first release; ALTER only when missing.
 */
function migrate(db: any): void {
  try {
    const have = new Set((db.prepare('PRAGMA table_info(decisions)').all() as Array<{ name: string }>).map((c) => c.name))
    for (const c of ['sandbox', 'alias_of', 'paths']) if (!have.has(c)) db.exec(`ALTER TABLE decisions ADD COLUMN ${c} TEXT`)
  } catch (e) { logWarn('telemetry', 'column migration failed (new columns stay empty)', e) }
  try {
    db.exec('DELETE FROM decisions WHERE rowid NOT IN (SELECT MAX(rowid) FROM decisions GROUP BY id)')
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_decisions_id ON decisions (id)')
  } catch (e) { logWarn('telemetry', 'dedupe migration failed (upsert still dedupes this process)', e) }
}

function lockDownFiles(dbPath: string): void {
  try { chmodSync(dbPath, 0o600) } catch (e) { logWarn('telemetry', 'could not chmod the telemetry DB to 0600', e) }
  // B9: the WAL and SHM sidecars carry the same command history and are
  // created on first write — lock them down too, best effort.
  for (const suffix of ['-wal', '-shm']) {
    try { chmodSync(dbPath + suffix, 0o600) } catch { /* not created yet */ }
  }
}

/**
 * Retention: a long-lived opt-in DB must not grow forever. Old rows are
 * dropped at startup (indexed on `at`, so this is cheap). 0 = keep forever.
 */
function dropOldRows(db: any, retentionDays: number): void {
  if (retentionDays <= 0) return
  try {
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
    db.prepare('DELETE FROM decisions WHERE at < ?').run(cutoff)
    db.prepare('DELETE FROM events WHERE at < ?').run(cutoff)
  } catch (e) { logWarn('telemetry', 'retention cleanup failed', e) }
}
