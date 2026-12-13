/**
 * Outcome resolution. Precedence is fixed: deny > ledger > class default.
 *
 * A class set to `auto` can never lift the secrets deny tier or a network domain
 * that is not on the allowlist.
 *
 * @module dsh-vibe-guard/policy
 */

import { SECRETS_HINT } from './reflect.ts'
import { normalizeHost, type EffectClass } from './classifier.ts'
import type { Provenance, TrustLedger } from './ledger.ts'
import { capabilityFor, type Capability, type CapabilityRegistry } from './capabilities.ts'
import { NetworkGate, suggestedAlternative } from './network.ts'
import type { Rule, RuleStore } from './rules.ts'

export type Mode = 'auto' | 'ask' | 'deny'

/** The agent-facing line on every blocked call: escalate, do not work around it. */
export const ESCALATE_HINT = 'Blocked. Do not retry another way — escalate to the user (approval prompt, or ask for the access you need).'

/** Per-class tri-state override, user-configurable. */
export type ClassTable = Record<EffectClass, Mode>

/** The original posture: ask at every boundary, and never auto-allow what the parser cannot read. */
export const STRICT_TABLE: ClassTable = {
  'read-only': 'auto', 'workspace-write': 'auto', exec: 'ask', 'outside-workspace': 'ask',
  network: 'ask', destructive: 'ask', secrets: 'ask', 'rule-write': 'ask',
}

/** Vibe Guard off: the host's own sandbox/approval rules decide. Rule-write and the
 *  opaque-command floor keep their guard — the promise "never auto-allow what cannot
 *  be parsed" holds at every tier. Secrets are reviewable, not hard-blocked. */
export const OFF_TABLE: ClassTable = {
  'read-only': 'auto', 'workspace-write': 'auto', exec: 'ask', 'outside-workspace': 'auto',
  network: 'auto', destructive: 'auto', secrets: 'ask', 'rule-write': 'ask',
}

/** Default "steer" posture: work flows; only destructive and non-fetch network calls are stopped, and the model is asked to reflect first. */
export const DEFAULT_TABLE: ClassTable = {
  'read-only': 'auto',
  'workspace-write': 'auto',
  exec: 'auto',
  'outside-workspace': 'auto',
  network: 'auto',
  destructive: 'ask',
  secrets: 'ask',
  // The rule tool can never be auto-allowed: a rule is written only by a
  // confirmed call. Policy.resolve refuses to auto-allow this class even if the
  // table is set to auto, so the requirement is enforced by the gate.
  'rule-write': 'ask',
}

export interface Resolution {
  mode: Mode
  reason: string
  provenance: Provenance
  /** Presentation text for the UI, distinct from the logged reason. */
  displayReason: Record<string, string>
  /** What the agent must do next when the call is not allowed. */
  hint?: string
}

export interface PolicyInput {
  cls: EffectClass
  fingerprint: string
  scope: string
  host: string | null
  tool: string
  command: string
  /** The capability THIS call needs, so a grant is checked against what was granted. */
  capability?: Capability
  /** Resolved target path, for a path-prefix rule. */
  path?: string | null
  /** The action a rule is keyed on: class name or normalized command AST. */
  ruleAction?: string
  /** Normalized command part of this call, matched against a rule action. */
  commandPart?: string
  /** True when the command could not be parsed (variables, substitution, a `-c` payload). */
  opaque?: boolean
  /** True when every resolved path stays inside the workspace root. */
  insideWorkspace?: boolean
  /** The user's latest message asked for web research (user-sourced text only). */
  webResearch?: boolean
  /** The project key (workspace root) for `scope: 'project'` rules. */
  project?: string
}

/** A read-only fetch: curl/wget, no upload, non-GET verb, or file-writing output flag, output piped only into read-only filters. */
export function isFetchOnly(command: string): boolean {
  const [first = '', ...rest] = command.split('|')
  if (!/^\s*(curl|wget)\b/.test(first)) return false
  // `-o`/`-O`/`--output` write the body to a file — that is a write, not a fetch into the context.
  if (/(\s-d\b|--data|\s-F\b|--form|\s-T\b|--upload|--post|\s-X\s*(POST|PUT|PATCH|DELETE)|(\s|^)-o(\s|$)|--output(\s|=|$)|(\s|^)-O(\s|$)|;|&&|`|\$\(|>)/i.test(first)) return false
  return rest.every((seg) => /^\s*(head|tail|grep|jq|wc|sort|uniq|cut)\b[^;&`$>]*$/.test(seg))
}

export class Policy {
  table: ClassTable
  /** Strict posture = the table asks on exec and network. */
  get strict(): boolean { return this.table.exec === 'ask' && this.table.network === 'ask' }
  private ledger: TrustLedger
  private network: NetworkGate
  private capabilities: CapabilityRegistry
  private rules: RuleStore | null

  constructor(
    ledger: TrustLedger,
    network: NetworkGate,
    capabilities: CapabilityRegistry,
    table: ClassTable = DEFAULT_TABLE,
    rules: RuleStore | null = null,
  ) {
    this.table = { ...table }
    this.ledger = ledger
    this.network = network
    this.capabilities = capabilities
    this.rules = rules
  }

  /**
   * Resolve one call. Precedence is fixed: deny tier > user deny rules > network >
   * ledger > user allow rule > capability > class default. A user deny rule is
   * permanent — nothing, including a later allow rule or a tier change, lifts it.
   */
  resolve(input: PolicyInput): Resolution {
    // 1. Secrets are NOT a hard block (BUG-54): a call that touches a secrets path
    //    becomes an ask and is routed to the LLM reviewer, which judges whether this
    //    exact read serves the user's task. A user deny rule (step 2) still wins.
    if (input.cls === 'secrets') {
      const reason = `ask: ${input.command} touches a secrets path. The LLM reviewer decides whether this read serves the user's task.`
      return {
        mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason },
        hint: SECRETS_HINT,
      }
    }

    // 2. User deny rules, permanent once written.
    if (this.rules !== null) {
      const deny = this.rules.denyMatch(input.scope, input.path ?? null, input.host, input.project)
      if (deny !== undefined) {
        const reason = `deny tier: user rule "${deny.text}" (confirmed ${new Date(deny.at).toISOString()}) covers this call. A deny rule cannot be overridden by an allow rule, a grant, or a tier change.`
        return {
          mode: 'deny', reason, provenance: 'user-instruction', displayReason: { en: reason },
          hint: 'Blocked for good. Do not retry another way — ask the user to revoke the rule if this should run.',
        }
      }
    }

    // 2. Network default-deny. An unlisted domain is not a grant, even if the
    //    class is set to auto. A listed domain resolves to auto — the allowlist
    //    entry is itself user-sourced evidence.
    if (input.cls === 'network' && input.host !== null) {
      // "pls research on the web" in the user's own latest message makes plain fetches
      // fine for THIS turn only. Not an allowlist entry; uploads, ssh, push, installs still ask.
      if (input.webResearch === true && isFetchOnly(input.command) && !this.network.allowed(input.scope, input.host)) {
        const reason = `auto: you asked for web research in your latest message, so a read-only fetch of ${input.host} is allowed for this turn.`
        return { mode: 'auto', reason, provenance: 'user-instruction', displayReason: { en: reason } }
      }
      // Only a plain read-only FETCH (curl/wget GET, no file output) rides the
      // "read-only fetch" auto-pass in the steer posture. Everything else network
      // — ssh, scp, nc, git clone, uploads, push — must be on the allowlist: the
      // old `!curl-wget → auto` branch waved ssh to any host through as a
      // "read-only fetch".
      if (!this.strict && !this.network.allowed(input.scope, input.host)
        && /^\s*(curl|wget)\b/.test(input.command) && isFetchOnly(input.command)
        && !/\bgit\s+push\b/.test(input.command)) {
        const reason = `auto: read-only fetch of ${input.host}.`
        return { mode: 'auto', reason, provenance: 'class-default', displayReason: { en: reason } }
      }
      if (!this.network.allowed(input.scope, input.host)) {
        const alt = suggestedAlternative(input.command)
        const reason = `network: ${input.host} is not on this session's domain allowlist (default-deny). Sanctioned alternative: ${alt}`
        return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
      }
      const grant = this.network.view(input.scope).find((g) => g.domain === normalizeHost(input.host))
      const reason = `auto: domain ${input.host} is on the session allowlist (granted ${new Date(grant?.grantedAt ?? 0).toISOString()} by ${grant?.source ?? 'user'}).`
      return { mode: 'auto', reason, provenance: grant?.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 3. Ledger: only user-sourced evidence can downgrade ask to auto.
    const grant = this.ledger.lookup(input.fingerprint, input.scope)
    if (grant !== undefined) {
      const reason = `auto: user-sourced grant for the exact parsed command (scope ${input.scope}, expires ${new Date(grant.expiresAt ?? 0).toISOString()}).`
      return { mode: 'auto', reason, provenance: grant.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 4. User allow rule — authority is the confirmed call, keyed on the action,
    // never a glob. A deny rule has already been checked above and always wins.
    if (this.rules !== null) {
      const allow = this.rules.allowMatch(input.scope, input.ruleAction ?? input.fingerprint, input.commandPart ?? '', input.project)
      if (allow !== undefined) {
        const reason = `auto: user rule "${allow.text}" (confirmed ${new Date(allow.at).toISOString()}, scope ${allow.scope}) allows this action.`
        return { mode: 'auto', reason, provenance: 'user-instruction', displayReason: { en: reason } }
      }
    }

    // 5. Capability grant, checked against the capability THIS call needs — a
    // tool-wide `read` grant must not auto-allow a destructive call.
    const needed = input.capability ?? capabilityFor(input.cls, input.host ?? null)
    const capGrant = this.capabilities.granted(input.tool, needed, input.scope)
    if (capGrant !== undefined) {
      const reason = `auto: capability grant ${capGrant.capability.kind} for tool "${input.tool}" (granted ${new Date(capGrant.grantedAt).toISOString()}).`
      return { mode: 'auto', reason, provenance: capGrant.source === 'user' ? 'user-instruction' : 'approval-click', displayReason: { en: reason } }
    }

    // 6. An unparseable command can never reach the class default as auto — at
    //    ANY tier, including the strict table where most classes are auto. The
    //    promise is "never auto-allow what cannot be parsed": a variable, a command
    //    substitution or a `-c` payload hides the effect, so the class the parser
    //    picked (often read-only for `echo $HOME`) is not evidence of safety. User-
    //    sourced authority above still covers it — the user approved that exact
    //    string — but the class default alone cannot.
    if (input.opaque === true) {
      const reason = `ask: the command cannot be parsed (${input.command}), so its effect is unknown. The class default cannot auto-allow what the parser cannot read.`
      return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
    }

    // 7. Destructive is scoped by where it lands. Deleting inside the workspace is
    //    ordinary work the sandbox already covers, so `rm build/` runs. The same
    //    command aimed at the home root, `/`, or anything outside the workspace is
    //    escalation territory, not a silent block.
    if (input.cls === 'destructive' && input.insideWorkspace === true) {
      const reason = 'auto: destructive inside the workspace, which the sandbox already covers.'
      return { mode: 'auto', reason, provenance: 'class-default', displayReason: { en: reason } }
    }

    // 8. Class default. `rule-write` can never be auto-allowed, whatever the table
    //    says: the agent may propose a rule, only a confirmed call writes one.
    if (input.cls === 'rule-write') {
      const reason = 'rule-write: a rule is written only by a confirmed call. This class cannot be set to auto.'
      return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
    }

    const mode = this.table[input.cls] ?? 'ask'
    // A class the user set to deny is not a wall: it becomes an escalation, so the
    // user can still approve this one call. Only the secrets tier and a user deny
    // rule block outright, and both say so in their hint.
    if (mode === 'deny') {
      const reason = `ask: class "${input.cls}" is set to deny, so this needs the user's decision.`
      return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
    }
    // `exec` means "the parser cannot tell what this does". A command that reaches
    // the class default as `exec` has already been shown to stay inside the workspace
    // and touch no network, no secrets and nothing destructive — a stricter class
    // would have won. The sandbox already covers exactly that, so the plugin must not
    // be stricter than the sandbox: `npm test` runs without a prompt. An unparseable
    // command (variables, substitution, a `bash -c "..."` payload) stays ask, because
    // the payload is invisible here. A user-set exec mode always wins over this.
    if (input.cls === 'exec' && mode === 'ask' && input.opaque !== true) {
      const reason = 'auto: parsed command, no boundary crossed — the sandbox already covers it.'
      return { mode: 'auto', reason, provenance: 'class-default', displayReason: { en: reason } }
    }
    const reason = mode === 'auto'
      ? `auto: class "${input.cls}" is auto-allowed by the mode table.`
      : `ask: class "${input.cls}" requires a decision.`
    return { mode, reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
  }
}
