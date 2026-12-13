/**
 * Local telemetry sink — OPTIONAL, OFF by default (`config.telemetry.enabled`).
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
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import type { Decision } from './audit.ts'

export interface TelemetryConfig {
  /** Master switch. Default false — nothing is written unless the user opts in. */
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
  private warned = false

  constructor(dbPath?: string, retentionDays: number = DEFAULT_RETENTION_DAYS) {
    this.dbPath = dbPath ?? join(homedir(), '.dsh', 'vibe-guard', 'telemetry.sqlite')
    try {
      mkdirSync(dirname(this.dbPath), { recursive: true })
      const DatabaseSync = loadDatabaseSync()
      if (DatabaseSync === null) {
        this.warnOnce('telemetry: node:sqlite unavailable (needs Node >= 22.5) — telemetry disabled')
        return
      }
      this.db = new DatabaseSync(this.dbPath)
      this.db.exec('PRAGMA journal_mode = WAL;')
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
          latency_ms  INTEGER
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
      try { chmodSync(this.dbPath, 0o600) } catch { /* best effort */ }
      // Retention: a long-lived opt-in DB must not grow forever. Old rows are
      // dropped at startup (indexed on `at`, so this is cheap). 0 = keep forever.
      if (retentionDays > 0) {
        try {
          const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000
          this.db.prepare('DELETE FROM decisions WHERE at < ?').run(cutoff)
          this.db.prepare('DELETE FROM events WHERE at < ?').run(cutoff)
        } catch { /* retention is best effort */ }
      }
    } catch {
      this.dead = true
      this.warnOnce(`telemetry: could not open ${this.dbPath} — telemetry disabled`)
    }
  }

  /** Record one guard decision. Never throws. */
  decision(d: TelemetryDecision): void {
    if (this.db === null || this.dead) return
    try {
      this.db
        .prepare(`INSERT INTO decisions (id, at, session, tool, command, fingerprint, cls, outcome, reason, provenance, latency_ms)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(d.id, d.at, d.session ?? null, d.tool ?? null, d.command ?? null, d.fingerprint ?? null,
          d.cls ?? null, d.outcome, d.reason ?? null, d.provenance ?? null,
          typeof d.latencyMs === 'number' ? Math.round(d.latencyMs) : null)
    } catch {
      this.dead = true
      this.warnOnce('telemetry: decision write failed — telemetry disabled for this process')
    }
  }

  /** Record a lifecycle event (startup, tier change, reviewer verdict, rule write, …). Never throws. */
  event(kind: string, session: string | null, detail: Record<string, unknown> = {}): void {
    if (this.db === null || this.dead) return
    try {
      this.db
        .prepare('INSERT INTO events (at, kind, session, detail) VALUES (?, ?, ?, ?)')
        .run(Date.now(), kind, session ?? null, JSON.stringify(detail))
    } catch {
      this.dead = true
      this.warnOnce('telemetry: event write failed — telemetry disabled for this process')
    }
  }

  /** Close the database. The long-running plugin never calls this; tests do,
   *  because an open node:sqlite handle keeps the process alive. */
  close(): void {
    try { this.db?.close() } catch { /* best effort */ }
    this.db = null
    this.dead = true
  }

  private warnOnce(message: string): void {
    if (this.warned) return
    this.warned = true
    try { console.warn(message) } catch { /* nothing left to do */ }
  }
}
