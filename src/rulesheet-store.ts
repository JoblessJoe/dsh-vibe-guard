/**
 * The user's editable rulesheet: free-text standing rules (allow / deny /
 * environment) persisted under ~/.dsh/ and merged over the built-in floor at
 * review time. Two writers exist: the Web UI (POST /api/dsh-vibe-guard/
 * rulesheet) and the confirmed agent tool (vibe_guard_rulesheet, class
 * rule-write — never auto-allowed). Both go through `save`, which sanitizes.
 *
 * The built-in floor (BUILTIN_RULES) is NOT stored here and cannot be edited
 * through this store — it is code, and the merge always re-adds it (BUG-60).
 *
 * @module dsh-vibe-guard/rulesheet-store
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { logWarn, logError } from './log.ts'

/** The persisted rulesheet (JSON). Outside the repo, never published. */
export const RULESHEET_FILE = join(homedir(), '.dsh', 'vibe-guard-rulesheet.json')

/** Caps: a rulesheet is a handful of standing rules, not a document. */
export const RULESHEET_MAX_LINES = 40
export const RULESHEET_MAX_LINE = 500

export interface RulesheetFile {
  allow: string[]
  deny: string[]
  environment: string[]
}

export const emptyRulesheet = (): RulesheetFile => ({ allow: [], deny: [], environment: [] })

/** Validate + sanitize one section. Returns the cleaned list or an error code. */
function cleanSection(lines: unknown): { ok: true; lines: string[] } | { ok: false; code: string } {
  if (!Array.isArray(lines)) return { ok: false, code: 'notAnArray' }
  if (lines.length > RULESHEET_MAX_LINES) return { ok: false, code: 'tooManyLines' }
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of lines) {
    if (typeof raw !== 'string') return { ok: false, code: 'notAString' }
    const line = raw.trim()
    if (line === '') continue
    if (line.length > RULESHEET_MAX_LINE) return { ok: false, code: 'lineTooLong' }
    if (seen.has(line)) continue // dedupe, keep first
    seen.add(line)
    out.push(line)
  }
  return { ok: true, lines: out }
}

export class RulesheetStore {
  private user: RulesheetFile = emptyRulesheet()
  private file: string | null

  /** @param file - the JSON path; omit for an in-memory store (tests). */
  constructor(file: string | null = RULESHEET_FILE) {
    this.file = file
    if (file !== null) this.load(file)
  }

  private load(file: string): void {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<RulesheetFile>
      this.user = {
        allow: Array.isArray(parsed.allow) ? parsed.allow.filter((l): l is string => typeof l === 'string') : [],
        deny: Array.isArray(parsed.deny) ? parsed.deny.filter((l): l is string => typeof l === 'string') : [],
        environment: Array.isArray(parsed.environment) ? parsed.environment.filter((l): l is string => typeof l === 'string') : [],
      }
    } catch (e) {
      // Missing = first run. Torn/unreadable = the user's standing rules are NOT active: say so.
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') logWarn('rulesheet', `could not read ${file} — starting with an empty user rulesheet`, e)
    }
  }

  /** A copy of the stored user lines — never the live object. */
  view(): RulesheetFile {
    return { allow: [...this.user.allow], deny: [...this.user.deny], environment: [...this.user.environment] }
  }

  /** The only write path. Sanitizes; a bad section rejects the WHOLE save. */
  save(next: Partial<RulesheetFile>): { ok: true; user: RulesheetFile } | { ok: false; code: string } {
    const sections: Array<keyof RulesheetFile> = ['allow', 'deny', 'environment']
    const cleaned = emptyRulesheet()
    for (const key of sections) {
      const value = next[key] ?? []
      const res = cleanSection(value)
      if (!res.ok) return { ok: false, code: res.code }
      cleaned[key] = res.lines
    }
    if (this.file !== null) {
      try {
        mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
        // Write-then-rename: a torn write never leaves a half file.
        const tmp = `${this.file}.tmp`
        writeFileSync(tmp, `${JSON.stringify(cleaned, null, 2)}\n`, { mode: 0o600 })
        renameSync(tmp, this.file)
      } catch (e) {
        // Do NOT apply an edit the user was told was saved: report the failure instead.
        logError('rulesheet', `could not save ${this.file}`, e)
        return { ok: false, code: 'writeFailed' }
      }
    }
    this.user = cleaned
    return { ok: true, user: this.view() }
  }
}