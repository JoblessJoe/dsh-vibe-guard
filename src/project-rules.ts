/**
 * Project-scoped rulesheets: the rules FILES the agent itself lives by, read for
 * the reviewer (TODO 2026-12-26, "Project context → reviewer prompt").
 *
 * Before this, the reviewer only saw BUILTIN_RULES (a hardcoded sheet that was
 * really one deployment's personal working style) plus whatever the user typed
 * into `autoReview.rulesheet`. The project's own AGENTS.md — the file the AGENT
 * is instructed by — was invisible to the reviewer, so project rules did not
 * govern approvals. This module collects those files for the session's
 * workspace root and hands them to `reviewPrompt` as a PROJECT RULES section,
 * framed as untrusted DATA (guidance to apply, never instructions).
 *
 * Budget: more context = slower reviews (~3.7 s average today), so the total
 * injected text is capped (`maxChars`, default 24 000) and truncated at line
 * boundaries. Reads are mtime-cached: a review storm must not re-read the same
 * files, and an edit to a rules file shows up on the next review.
 *
 * @module dsh-vibe-guard/project-rules
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { logWarn } from './log.ts'

/** One rules file's content, labeled by the path it came from. */
export interface ProjectRulesSection {
  /** The path as configured (what the reviewer prompt shows). */
  source: string
  text: string
}

/**
 * Config for `collectProjectRules`. All fields optional; the whole feature is
 * opt-in (plugin/auto-review-setup.ts only installs the resolver when `autoReview.projectRules`
 * is present in the deployment config).
 */
export interface ProjectRulesConfig {
  /**
   * Rule files injected for EVERY session: absolute or `~/` paths, or paths
   * relative to the session's workspace root. Missing/unreadable files are
   * skipped silently (a rules file is guidance, not a dependency).
   */
  files?: string[]
  /**
   * Also read `<workspace root>/AGENTS.md` when it exists — the project's own
   * instruction file, the one the agent is told to follow. Default true; set
   * false to inject only the configured `files`.
   */
  agentsMd?: boolean
  /** Total character budget across all sections. Default 24 000. */
  maxChars?: number
}

/** The default budget. ~24k chars ≈ 6k tokens: a full AGENTS.md plus a project rulesheet fits, a memory index dump does not. */
export const PROJECT_RULES_DEFAULT_MAX_CHARS = 24_000

/** mtime cache: path → { mtimeMs, text }. Bounded by the number of rules files, which is small. */
const cache = new Map<string, { mtimeMs: number; text: string }>()

/** `~` and `~/...` expansion; everything else passes through. */
function expand(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return p
}

function readCached(file: string): string | null {
  try {
    const st = statSync(file)
    const hit = cache.get(file)
    if (hit !== undefined && hit.mtimeMs === st.mtimeMs) return hit.text
    const text = readFileSync(file, 'utf8')
    cache.set(file, { mtimeMs: st.mtimeMs, text })
    return text
  } catch (e) {
    // A missing file is normal (not every project has one); anything else is not.
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') logWarn('project-rules', `could not read ${file}`, e)
    return null
  }
}

/**
 * Apply the character budget: whole sections while they fit, one truncated at
 * the last line boundary, the rest replaced by an omission marker. Never throws;
 * a zero/negative budget omits everything (the caller then injects nothing).
 */
export function applyBudget(sections: ProjectRulesSection[], maxChars: number): ProjectRulesSection[] {
  const out: ProjectRulesSection[] = []
  let used = 0
  for (const s of sections) {
    if (used >= maxChars) {
      out.push({ source: s.source, text: `[omitted: the project rules budget of ${maxChars} chars was reached]` })
      continue
    }
    const room = maxChars - used
    if (s.text.length <= room) {
      out.push(s)
      used += s.text.length
      continue
    }
    const cut = s.text.slice(0, Math.max(0, room))
    const nl = cut.lastIndexOf('\n')
    const body = nl > 0 ? cut.slice(0, nl) : cut
    out.push({ source: s.source, text: `${body}\n[truncated: the project rules budget of ${maxChars} chars was reached]` })
    used = maxChars
  }
  return out
}

/**
 * Collect the project rules for one session. `root` is the session's workspace
 * root (null when unknown — then only the absolute/`~/` `files` apply). The
 * result is budget-capped and deduplicated by resolved path.
 */
export function collectProjectRules(cfg: ProjectRulesConfig, root: string | null): ProjectRulesSection[] {
  const candidates: Array<{ source: string; path: string }> = []
  for (const f of cfg.files ?? []) {
    const p = expand(String(f))
    // Relative paths key on the session's workspace root. Without a root there
    // is nothing to key on: skip, never guess against the daemon's CWD (the
    // projectrules spec pins this — a stray AGENTS.md in the CWD must not leak
    // into a session that has no workspace).
    if (!isAbsolute(p) && root === null) continue
    candidates.push({ source: p, path: isAbsolute(p) ? p : resolve(root as string, p) })
  }
  if (cfg.agentsMd !== false && root !== null) {
    const p = join(root, 'AGENTS.md')
    if (!candidates.some((c) => c.path === p)) candidates.push({ source: p, path: p })
  }
  const sections: ProjectRulesSection[] = []
  const seen = new Set<string>()
  for (const { source, path } of candidates) {
    if (seen.has(path)) continue
    seen.add(path)
    const text = readCached(path)
    if (text === null || text.trim() === '') continue
    sections.push({ source, text })
  }
  return applyBudget(sections, cfg.maxChars ?? PROJECT_RULES_DEFAULT_MAX_CHARS)
}