/**
 * User-editable rules (T1).
 *
 * The agent may PROPOSE a rule; only a confirmed call writes one. That is enforced
 * structurally, not by prompt politeness: the `rule-write` class can never be
 * `auto`, so every `vibe_guard_rule` call is an ask, and the tool body runs only
 * after the user confirmed it.
 *
 * Authority is the confirmed call, not the paraphrase: the user's own wording is
 * stored as `text`, the agent's phrasing only as `request`. A rule whose text is
 * not user-sourced (a file, a tool result, a web page) is rejected.
 *
 * Deny rules are permanent once written — nothing can lift the deny tier, including
 * a later allow rule or a tier change. Only the user revokes, through the existing
 * revoke path.
 *
 * Persistence: append-only JSONL under ~/.dsh/ (per project). The store refuses to
 * write outside the confirmed-call path.
 *
 * @module dsh-vibe-guard/rules
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { logWarn, logError } from './log.ts'
import { dirname } from 'node:path'
import { CALL_MAP_CAP } from './consts.ts'

export type RuleEffect = 'allow' | 'deny' | 'never-read'
export type RuleScope = 'session' | 'project'

export interface Rule {
  id: string
  at: number
  /** Class name or normalized command AST — the same shape a grant is keyed on. */
  action: string
  /** Path prefix or host, resolved; null for a class-wide rule. */
  target: string | null
  effect: RuleEffect
  scope: RuleScope
  /** Session id or project key the rule applies to. */
  scopeKey: string
  /** ms epoch; null = permanent. A deny rule is always permanent. */
  expiresAt: number | null
  /** The user's own wording, verbatim. */
  text: string
  /** The agent's phrasing of the request, kept separate from the user's text. */
  request: string
  /** Only a confirmed call sets this true; a proposal never becomes authority. */
  confirmed: boolean
  provenance: 'user-confirmed' | 'agent-proposed'
  /** The Session the rule was written from, for the user-source check. */
  sessionId: string
}

  /** Whether a rule's text came from the user directly. Mirrors dsh Auto's rule. */
export type SourceCheck = (sessionId: string, text: string) => boolean

/**
 * The project key a `scope: 'project'` rule is keyed on: the workspace root.
 * Two sessions opened in the same checkout share it, so a project rule applies
 * across them; different checkouts are different projects. (A git-root walk
 * would be finer, but the workspace root is what the sandbox already treats as
 * the unit of work — keep the two aligned.)
 */
export function projectKeyOf(cwd: string): string {
  return cwd
}

export class RuleStore {
  private rules: Rule[] = []
  private file: string | null

  /**
   * @param file - append-only JSONL under ~/.dsh/. Omit for an in-memory store
   *   (tests). The store only writes through `confirm`.
   * @param isUserText - source gate. Only user-sourced text can create a rule.
   */
  constructor(
    file: string | null = null,
    private isUserText: SourceCheck = () => true,
  ) {
    this.file = file
    if (file !== null) this.load(file)
  }
  private load(file: string): void {
    try {
      const rows: Array<Rule | { tombstone: true; id: string | null; at: number }> = []
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (line.trim() === '') continue
        try { rows.push(JSON.parse(line) as Rule) } catch (e) { logWarn('rules', `skipped an unreadable line in ${file} (never rewritten)`, e) }
      }
      const tombstoned = new Set(rows.filter((r) => (r as { tombstone?: boolean }).tombstone === true)
        .map((r) => (r as { id: string | null }).id))
      this.rules = rows.filter((r) => (r as { tombstone?: boolean }).tombstone !== true && !tombstoned.has((r as Rule).id)) as Rule[]
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') logError('rules', `could not read ${file} — NO saved rules are active (user deny rules included)`, e)
    }
  }

  /** Record a proposal. This is presentation state, not authority.
   *  UNCONFIRMED proposals are capped (code review 2026-12-26, GROUP C): a flood
   *  of proposals must not grow the in-memory list without bound, so the oldest
   *  unconfirmed proposal is dropped first. Confirmed rules are never dropped —
   *  they are authority, and this cap is presentation hygiene only. */
  propose(input: Omit<Rule, 'id' | 'at' | 'confirmed' | 'provenance'>): Rule {
    const rule: Rule = {
      ...input,
      id: crypto.randomUUID(),
      at: Date.now(),
      confirmed: false,
      provenance: 'agent-proposed',
    }
    const pending = this.rules.filter((r) => !r.confirmed)
    if (pending.length >= CALL_MAP_CAP) {
      const oldest = pending[0]
      this.rules.splice(this.rules.indexOf(oldest), 1)
    }
    this.rules.push(rule)
    return rule
  }

  /**
   * The only write path. Requires user-sourced text; a rule proposed from injected
   * content is rejected. Deny rules are permanent.
   */
  confirm(id: string, sessionId: string, text: string): Rule | null {
    const rule = this.rules.find((r) => r.id === id)
    if (rule === undefined) return null
    if (!this.isUserText(sessionId, text)) return null
    rule.text = text
    rule.confirmed = true
    rule.provenance = 'user-confirmed'
    if (rule.effect === 'deny' || rule.effect === 'never-read') rule.expiresAt = null
    if (this.file !== null) this.persist(rule)
    return rule
  }

  private persist(rule: Rule): void {
    if (this.file === null) return
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      appendFileSync(this.file, `${JSON.stringify(rule)}\n`, { mode: 0o600 })
    } catch (e) {
      // The rule stays active for this process but will not survive a restart: say so.
      logError('rules', `could not save rule ${rule.id} to ${this.file} — it is active now but will be lost on restart`, e)
    }
  }

  /** A confirmed deny rule matching a path or host. Permanent: nothing overrides it.
   *  A `project`-scoped rule matches when `project` equals its scope key.
   *  `host` may be one host or every host of a compound command: a deny rule for
   *  a domain matches when ANY host of the call is that domain (BUG-57). */
  denyMatch(scopeKey: string, path: string | readonly string[] | null, host: string | readonly string[] | null, project?: string, recursive = false): Rule | undefined {
    const paths = path === null ? [] : typeof path === 'string' ? [path] : path
    const hosts = host === null ? [] : Array.isArray(host) ? (host as readonly string[]) : [host]
    return this.live(scopeKey, project).find((r) => {
      if (r.effect !== 'deny' && r.effect !== 'never-read') return false
      if (r.target === null) return false
      // R7: every path of the call, not just the first. A recursive command that names an ANCESTOR of the target walks into it.
      const t = r.target
      if (paths.some((p) => p === t || p.startsWith(t.endsWith('/') ? t : `${t}/`) || (recursive && t.startsWith(p.endsWith('/') ? p : `${p}/`)))) return true
      if (hosts.some((h) => h === r.target)) return true
      return false
    })
  }

  /**
   * A confirmed allow rule for the exact action, never a glob. The action is the
   * command AST the user named ("git commit"), matched against the call's normalized
   * command part at a word boundary — so it covers `git commit -m x` but not
   * `git commit-tree`. A `project`-scoped rule matches when `project` equals its
   * scope key.
   */
  allowMatch(scopeKey: string, action: string, commandPart: string, project?: string): Rule | undefined {
    const live = this.live(scopeKey, project).filter((r) => r.effect === 'allow')
    const exact = live.find((r) => r.action === action || r.action === commandPart)
    if (exact !== undefined) return exact
    // R6: a compound command (`commandPart` = parts joined by ` ; `) is allowed only when EVERY part is covered by
    // an allow rule — `git commit -m x ; rm -rf y` is not "git commit".
    let first: Rule | undefined
    for (const part of commandPart.split(' ; ')) {
      const hit = live.find((r) => r.action === part || part.startsWith(`${r.action} `))
      if (hit === undefined) return undefined
      first ??= hit
    }
    return first
  }

  private live(scopeKey: string, project?: string): Rule[] {
    return this.rules.filter((r) => {
      if (!r.confirmed) return false
      if (r.scopeKey !== scopeKey && !(r.scope === 'project' && project !== undefined && r.scopeKey === project)) return false
      return r.expiresAt === null || r.expiresAt >= Date.now()
    })
  }

  /**
   * Revoke. A deny rule can only be revoked here, and only by the user — the agent
   * has no path to it, because the agent has no path to this store at all.
   */
  revoke(id: string): boolean {
    const rule = this.rules.find((r) => r.id === id)
    if (rule === undefined) return false
    this.rules = this.rules.filter((r) => r.id !== id)
    if (this.file !== null) {
      try {
        mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
        // A tombstone line keeps the file append-only: nothing is edited in place,
        // and the live view is rebuilt from the tombstones on the next load.
        appendFileSync(this.file, `${JSON.stringify({ tombstone: true, id, at: Date.now() })}\n`, { mode: 0o600 })
      } catch (e) {
        logError('rules', `revoked rule ${id} but could not write the tombstone to ${this.file} — it will REAPPEAR after a restart`, e)
      }
    }
    return true
  }

  /**
   * The rules visible to one session. `project` (MED-3): the session's workspace
   * root, so a `project`-scoped rule — which keys on that root, not on any one
   * session — shows in the tab and status like every other rule it governs.
   * Without it, project rules work (denyMatch/allowMatch) but are invisible.
   */
  view(scopeKey?: string, project?: string): Rule[] {
    if (scopeKey === undefined) return this.rules
    return this.rules.filter((r) => r.scopeKey === scopeKey
      || (project !== undefined && r.scope === 'project' && r.scopeKey === project))
  }
}
