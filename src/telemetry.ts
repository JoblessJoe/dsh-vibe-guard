/**
 * Local telemetry sink — ON by default since 2026-12-29 (`config.telemetry.enabled: false` opts out).
 *
 * Persists every guard decision and the interesting lifecycle events to a local
 * SQLite database so the user can analyze the guard's behaviour after a run:
 * what got auto-allowed, what was asked, what was denied, what the reviewer
 * decided, how long the gate took, and how asks resolved.
 *
 * Privacy:
 * - The DB lives on the user's machine only (default `~/.dsh/vibe-guard/telemetry.sqlite`).
 * - chmod 600 on create.
 * - Zero network I/O in this module — nothing is ever uploaded.
 * - Not part of the published package: package.json "files" ships lib/,
 *   cordis.patch.yml and icon.svg only, and the DB path is outside the repo.
 *
 * Reliability:
 * - Every method is fail-safe. A broken or missing database must NEVER break a
 *   permission decision: failures are swallowed after one warning and the sink
 *   turns into a no-op.
 * - Requires Node >= 22.5 (`node:sqlite`). Loaded defensively so older hosts
 *   keep working with telemetry simply disabled.
 *
 * @module dsh-vibe-guard/telemetry
 */

import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { createRequire } from 'node:module'
import type { Decision } from './audit.ts'
import { TELEMETRY_DB } from './paths.ts'
import { redactText, redactValue } from './redact.ts'
import { logWarn } from './log.ts'

export interface TelemetryConfig {
  /** Master switch. Default TRUE (full transparency); set false to opt out. */
  enabled?: boolean
  /** Override the DB location. Default `~/.dsh/vibe-guard/telemetry.sqlite`. */
  dbPath?: string
  /** Drop rows older than this many days at startup. Default 30; 0 = keep forever. */
  retentionDays?: number
}

/** Default retention: a month of decisions is plenty for the weekly check-in. */
export const DEFAULT_RETENTION_DAYS = 30

/** A Decision plus the gate's own processing time in milliseconds. */
export interface TelemetryDecision extends Decision {
  latencyMs?: number
}

/** Defensive loader: node:sqlite is experimental (Node >= 22.5) and absent on older hosts. */
function loadDatabaseSync(): ((path: string) => any) | null {
  try {
    const req = createRequire(import.meta.url)
    const mod = req('node:sqlite') as { DatabaseSync?: new (path: string) => any }
    return typeof mod.DatabaseSync === 'function' ? mod.DatabaseSync : null
  } catch {
    return null
  }
}

export class Telemetry {
  readonly dbPath: string
  private db: any = null
  private dead = false
  /** Rows written / failed since start, so a silently dying sink is visible (R16). */
  private written = 0
  private failed = 0
  private lastError: string | null = null
  /** Called ONCE, at the first write failure (index.ts raises a chat notice + trajectory event). */
  onFailure: ((message: string) => void) | null = null

  constructor(dbPath?: string, retentionDays: number = DEFAULT_RETENTION_DAYS) {
    this.dbPath = dbPath ?? TELEMETRY_DB
    try {
      mkdirSync(dirname(this.dbPath), { recursive: true, mode: 0o700 })
      try { chmodSync(dirname(this.dbPath), 0o700) } catch (e) { logWarn('telemetry', 'could not restrict the telemetry directory to 0700', e) }
      const DatabaseSync = loadDatabaseSync()
      if (DatabaseSync === null) {
        logWarn('telemetry', 'node:sqlite unavailable (needs Node >= 22.5) — telemetry disabled')
        return
      }
      this.db = new DatabaseSync(this.dbPath)
      this.db.exec('PRAGMA journal_mode = WAL;')
      // B9: two dsh processes sharing the DB must not kill the sink with
      // SQLITE_BUSY on the first concurrent write.
      this.db.exec('PRAGMA busy_timeout = 2000;')
      this.db.exec(`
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
      // Issue 2 (telemetry analysis 2026-12-26): one call, one row. decisions.id
      // IS the harness callId, but a call could be recorded twice — the gate's
      // `ask` row plus the auto-tier decision row for the same callId when the
      // tier flipped mid-call (ask at gate time, auto at answer time). CREATE
      // TABLE IF NOT EXISTS cannot add a PK to a live DB, so the dedupe is a
      // migration step: drop all but the LAST row per id (the final outcome),
      // then a unique index makes it self-enforcing from here on.
      // R23: columns added after the first release; ALTER only when missing.
      try {
        const have = new Set((this.db.prepare('PRAGMA table_info(decisions)').all() as Array<{ name: string }>).map((c) => c.name))
        for (const c of ['sandbox', 'alias_of', 'paths']) if (!have.has(c)) this.db.exec(`ALTER TABLE decisions ADD COLUMN ${c} TEXT`)
      } catch (e) { logWarn('telemetry', 'column migration failed (new columns stay empty)', e) }
      try {
        this.db.exec('DELETE FROM decisions WHERE rowid NOT IN (SELECT MAX(rowid) FROM decisions GROUP BY id)')
        this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_decisions_id ON decisions (id)')
      } catch (e) { logWarn('telemetry', 'dedupe migration failed (upsert still dedupes this process)', e) }
      try { chmodSync(this.dbPath, 0o600) } catch (e) { logWarn('telemetry', 'could not chmod the telemetry DB to 0600', e) }
      // B9: the WAL and SHM sidecars carry the same command history and are
      // created on first write — lock them down too, best effort.
      for (const suffix of ['-wal', '-shm']) {
        try { chmodSync(this.dbPath + suffix, 0o600) } catch { /* not created yet */ }
      }
      // Retention: a long-lived opt-in DB must not grow forever. Old rows are
      // dropped at startup (indexed on `at`, so this is cheap). 0 = keep forever.
      if (retentionDays > 0) {
        try {
          const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
          this.db.prepare('DELETE FROM decisions WHERE at < ?').run(cutoff)
          this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff)
        } catch (e) { logWarn('telemetry', 'retention cleanup failed', e) }
      }
    } catch (e) {
      this.dead = true
      logWarn('telemetry', `could not open ${this.dbPath} — telemetry disabled`, e)
    }
  }

  /** Record one guard decision. Never throws. */
  decision(d: TelemetryDecision): void {
    if (this.db === null || this.dead) return
    try {
      // One row per call (id IS the callId): a second record for the same call
      // REPLACES the first — the later row is the FINAL outcome (the gate's
      // provisional `ask`/`auto` row is superseded by the reviewer / auto-tier
      // decision that re-decided the call). INSERT OR IGNORE would keep the
      // provisional first row and lose the final one, so this is an upsert.
      this.db
        .prepare(`INSERT INTO decisions (id, at, session, tool, command, fingerprint, cls, outcome, reason, provenance, latency_ms, sandbox, alias_of, paths)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(id) DO UPDATE SET
                    at = excluded.at, session = excluded.session, tool = excluded.tool,
                    command = excluded.command, fingerprint = excluded.fingerprint,
                    cls = excluded.cls, outcome = excluded.outcome, reason = excluded.reason,
                    provenance = excluded.provenance, latency_ms = excluded.latency_ms,
                    sandbox = excluded.sandbox, alias_of = excluded.alias_of, paths = excluded.paths`)
        .run(d.id, d.at, d.session ?? null, d.tool ?? null, d.command == null ? null : redactText(d.command), d.fingerprint == null ? null : redactText(d.fingerprint),
          d.cls ?? null, d.outcome, d.reason == null ? null : redactText(d.reason), d.provenance ?? null,
          typeof d.latencyMs === 'number' ? Math.round(d.latencyMs) : null,
          d.sandbox ?? null, d.aliasOf ?? null, d.paths === undefined ? null : redactText(JSON.stringify(d.paths)))
      this.written++
    } catch (e) {
      // B9: one bad row must not kill the sink for the whole process — skip it.
      logWarn('telemetry', 'decision write failed — that row was skipped', e)
      this.noteFailure(e)
    }
  }

  /** Record a lifecycle event (startup, tier change, reviewer verdict, rule write, …). Never throws. */
  event(kind: string, session: string | null, detail: Record<string, unknown> = {}): void {
    if (this.db === null || this.dead) return
    // B9: a circular or unserializable detail used to throw here and (via the
    // old dead-on-write path) killed the ENTIRE sink. Serialize per event with a
    // fallback; only a failed WRITE disables the sink.
    let serialized: string
    try { serialized = JSON.stringify(redactValue(detail)) } catch { serialized = String(detail) }
    try {
      this.db
        .prepare('INSERT INTO events (at, kind, session, detail) VALUES (?, ?, ?, ?)')
        .run(Date.now(), kind, session ?? null, serialized)
      this.written++
    } catch (e) {
      this.dead = true
      logWarn('telemetry', 'event write failed — telemetry disabled for this process', e)
      this.noteFailure(e)
    }
  }

  private noteFailure(e: unknown): void {
    this.failed++
    const first = this.lastError === null
    this.lastError = e instanceof Error ? e.message : String(e)
    if (!first) return
    try { this.onFailure?.(`telemetry is failing (${this.lastError}) — the persisted decision log is incomplete from now on`) } catch { /* nothing left */ }
  }

  /** Sink health for `vibe_guard_status` (R16): a dead sink must not look authoritative. */
  health(): { alive: boolean; written: number; failed: number; lastError: string | null } {
    return { alive: this.db !== null && !this.dead, written: this.written, failed: this.failed, lastError: this.lastError }
  }


  /**
   * C1/C5: persisted decisions (survive a restart), filtered, newest first. Rows
   * are already redacted at write time; `review` (the reviewer's prompt + answer
   * for the same session+command) is re-redacted on the way out.
   * The review join prefers the callId on the review event (R23); events written
   * before that fall back to (session, command) text.
   */
  query(f: { session?: string; outcome?: string; cls?: string; since?: number; until?: number; limit?: number; withReview?: boolean } = {}): Array<Record<string, unknown>> {
    if (this.db === null || this.dead) return []
    try {
      const where: string[] = []
      const args: Array<string | number> = []
      if (f.session) { where.push('session = ?'); args.push(f.session) }
      if (f.outcome) { where.push('outcome = ?'); args.push(f.outcome) }
      if (f.cls) { where.push('cls = ?'); args.push(f.cls) }
      if (f.since !== undefined) { where.push('at >= ?'); args.push(f.since) }
      if (f.until !== undefined) { where.push('at <= ?'); args.push(f.until) }
      const limit = Math.min(Math.max(1, Math.floor(f.limit ?? 200)), 5000)
      const rows = this.db.prepare(`SELECT id, at, session, tool, command, fingerprint, cls, outcome, reason, provenance, latency_ms AS latencyMs, sandbox, alias_of AS aliasOf, paths
        FROM decisions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY at DESC LIMIT ${limit}`).all(...args) as Array<Record<string, any>>
      if (f.withReview !== true) return rows
      // R23: join on the callId the review event carries; older events (no callId) fall back to the command text.
      const byId = this.db.prepare(`SELECT detail FROM events WHERE kind = 'review' AND session = ? AND json_extract(detail, '$.callId') = ? ORDER BY at DESC LIMIT 1`)
      const rev = this.db.prepare(`SELECT detail FROM events WHERE kind = 'review' AND session = ? AND json_extract(detail, '$.command') = ? AND at <= ? ORDER BY at DESC LIMIT 1`)
      for (const r of rows) {
        try {
          const e = (byId.get(r.session, r.id) ?? rev.get(r.session, r.command, r.at + 60_000)) as { detail?: string } | undefined
          if (e?.detail) r.review = redactValue(JSON.parse(e.detail))
        } catch { /* no review for this row */ }
      }
      return rows
    } catch (e) {
      logWarn('telemetry', 'decision query failed', e)
      return []
    }
  }

  /** C4: fingerprints the user approved by click at least `min` times — rule candidates. */
  suggestions(min = 3): Array<{ fingerprint: string; command: string; cls: string; n: number }> {
    if (this.db === null || this.dead) return []
    try {
      return this.db.prepare(`SELECT fingerprint, MAX(command) AS command, cls, COUNT(*) AS n FROM decisions
        WHERE outcome = 'auto' AND provenance = 'approval-click' AND fingerprint != '' AND cls NOT IN ('secrets', 'rule-write')
        GROUP BY fingerprint, cls HAVING COUNT(*) >= ? ORDER BY n DESC LIMIT 50`).all(Math.max(3, Math.floor(min))) as any
    } catch (e) {
      logWarn('telemetry', 'suggestions query failed', e)
      return []
    }
  }

  /** Close the database. Called on plugin unload (index.ts registers the
   *  disposer through ctx.effect) and by tests — an open node:sqlite handle
   *  keeps the process alive. */
  close(): void {
    try { this.db?.close() } catch { /* best effort */ }
    this.db = null
    this.dead = true
  }

}
