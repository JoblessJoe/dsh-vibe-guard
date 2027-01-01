/**
 * Outcome resolution. Precedence is fixed: deny > ledger > class default.
 *
 * A class set to `auto` can never lift the secrets deny tier or a network domain
 * that is not on the allowlist.
 *
 * @module dsh-vibe-guard/policy
 */

import { SECRETS_HINT } from '../strings.ts'
import { normalizeHost } from '../classifier/index.ts'
import type { TrustLedger } from '../ledger.ts'
import { capabilityFor, type CapabilityRegistry } from '../capabilities.ts'
import { NetworkGate, suggestedAlternative } from '../network.ts'
import type { RuleStore } from '../rules.ts'
import { DEFAULT_TABLE, ESCALATE_HINT, type ClassTable } from './class-tables.ts'
import { isFetchOnly, isRiskyNetwork, urlCarriesData } from './fetch-commands.ts'
import type { PolicyInput, Resolution } from './policy-types.ts'

/** A command that walks directories: a deny rule on a child also covers a parent operand (`grep -r x ~`, `rm -rf ~`). */
const RECURSIVE = /(^|\s)(-[A-Za-z]*[rR]\b|--recursive\b|-[A-Za-z]*[rR][A-Za-z]*\s)|\b(find|du|tar|rsync|zip|rg|ag|tree)\b/

/** The plain `auto` resolution: the reason, who vouched for it. */
function autoResolution(reason: string, provenance: Resolution['provenance']): Resolution {
  return { mode: 'auto', reason, provenance, displayReason: { en: reason } }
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
   * Each step answers or passes (undefined) to the next.
   */
  resolve(input: PolicyInput): Resolution {
    const risky = input.cls === 'network' && isRiskyNetwork(input.command)
    return this.userDenyRule(input)
      ?? this.secretsReview(input)
      ?? this.networkAllowlist(input, risky)
      ?? this.ledgerGrant(input)
      ?? this.userAllowRule(input)
      ?? this.capabilityGrant(input, risky)
      ?? this.opaqueFloor(input)
      ?? this.destructiveInsideWorkspace(input)
      ?? this.classDefault(input, risky)
  }

  /**
   * User deny rules, permanent once written. A host deny rule matches when
   * ANY host of a compound command is its target (BUG-57).
   */
  private userDenyRule(input: PolicyInput): Resolution | undefined {
    if (this.rules === null) return undefined
    const deny = this.rules.denyMatch(input.scope, input.paths ?? input.path ?? null, input.hosts ?? input.host, input.project, RECURSIVE.test(input.command))
    if (deny === undefined) return undefined
    const reason = `deny tier: user rule "${deny.text}" (confirmed ${new Date(deny.at).toISOString()}) covers this call. A deny rule cannot be overridden by an allow rule, a grant, or a tier change.`
    return {
      mode: 'deny', reason, provenance: 'user-instruction', displayReason: { en: reason },
      hint: 'Blocked for good. Do not retry another way — ask the user to revoke the rule if this should run.',
    }
  }

  /**
   * Secrets are NOT a hard block (BUG-54): a call that touches a secrets path
   * becomes an ask and is routed to the LLM reviewer, which judges whether this
   * exact read serves the user's task. A user deny rule still wins.
   */
  private secretsReview(input: PolicyInput): Resolution | undefined {
    if (input.cls !== 'secrets') return undefined
    const reason = `ask: ${input.command} touches a secrets path. The LLM reviewer decides whether this read serves the user's task.`
    return {
      mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason },
      // R2: at the auto tier no review happened from the agent's seat — say so.
      agentReason: `${input.command} touches a secrets path. No reviewer cleared it.`,
      hint: SECRETS_HINT,
    }
  }

  /**
   * Network default-deny. An unlisted domain is not a grant, even if the
   * class is set to auto. A listed domain resolves to auto — the allowlist
   * entry is itself user-sourced evidence.
   */
  private networkAllowlist(input: PolicyInput, risky: boolean): Resolution | undefined {
    if (input.cls !== 'network' || risky) return undefined
    // BUG-57: EVERY host of a compound command is checked. The old version
    // keyed on `host` (the first one) only, so `ssh allowed && curl evil`
    // auto-passed behind the allowed host. A network call with no host at
    // all (`npm install`, registry-only) falls through to the class default
    // exactly as before — the allowlist has nothing to key on.
    const hosts = input.hosts ?? (input.host !== null ? [input.host] : [])
    if (hosts.length === 0) return undefined
    const unlisted = hosts.filter((h) => !this.network.allowed(input.scope, h))
    if (unlisted.length === 0) {
      const grant = this.network.view(input.scope).find((g) => g.domain === normalizeHost(hosts[0]))
      return autoResolution(
        `auto: domain ${hosts[0]} is on the session allowlist (granted ${new Date(grant?.grantedAt ?? 0).toISOString()} by ${grant?.source ?? 'user'}).`,
        grant?.source === 'user' ? 'user-instruction' : 'approval-click',
      )
    }
    if (input.webResearch === true && isFetchOnly(input.command) && !/\bgit\s+push\b/.test(input.command)) {
      // "pls research on the web" in the user's own latest message makes plain fetches
      // fine for THIS turn only. Not an allowlist entry; uploads, ssh, push, installs still ask.
      return autoResolution(`auto: you asked for web research in your latest message, so a read-only fetch of ${hosts[0]} is allowed for this turn.`, 'user-instruction')
    }
    if (!this.strict && unlisted.length === hosts.length
      && isFetchOnly(input.command) && !urlCarriesData(input.command) && !/\bgit\s+push\b/.test(input.command)) {
      // Only a plain read-only FETCH (curl/wget GET, no file output) rides the
      // "read-only fetch" auto-pass in the steer posture, and only when EVERY
      // host of the call is an unlisted fetch target — a command that mixes an
      // allowlisted host with an unlisted one is not "a fetch of an allowed
      // domain" (BUG-57). Everything else network — ssh, scp, nc, git clone,
      // uploads, push — must be on the allowlist: the old `!curl-wget → auto`
      // branch waved ssh to any host through as a "read-only fetch".
      return autoResolution(`auto: read-only fetch of ${hosts[0]}.`, 'class-default')
    }
    const alt = suggestedAlternative(input.command)
    const names = unlisted.join(', ')
    const reason = `network: ${names} ${unlisted.length === 1 ? 'is' : 'are'} not on this session's domain allowlist (default-deny). Sanctioned alternative: ${alt}`
    return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
  }

  /** Ledger: only user-sourced evidence can downgrade ask to auto. */
  private ledgerGrant(input: PolicyInput): Resolution | undefined {
    const grant = this.ledger.lookup(input.fingerprint, input.scope)
    if (grant === undefined) return undefined
    return autoResolution(
      `auto: user-sourced grant for the exact parsed command (scope ${input.scope}, expires ${new Date(grant.expiresAt ?? 0).toISOString()}).`,
      grant.source === 'user' ? 'user-instruction' : 'approval-click',
    )
  }

  /**
   * User allow rule — authority is the confirmed call, keyed on the action,
   * never a glob. A deny rule has already been checked above and always wins.
   */
  private userAllowRule(input: PolicyInput): Resolution | undefined {
    if (this.rules === null || input.opaque === true) return undefined // R6: an allow rule never lifts a command the parser cannot read
    const allow = this.rules.allowMatch(input.scope, input.ruleAction ?? input.fingerprint, input.commandPart ?? '', input.project)
    if (allow === undefined) return undefined
    return autoResolution(`auto: user rule "${allow.text}" (confirmed ${new Date(allow.at).toISOString()}, scope ${allow.scope}) allows this action.`, 'user-instruction')
  }

  /**
   * Capability grant, checked against the capability THIS call needs — a
   * tool-wide `read` grant must not auto-allow a destructive call.
   */
  private capabilityGrant(input: PolicyInput, risky: boolean): Resolution | undefined {
    const needed = input.capability ?? capabilityFor(input.cls, input.host ?? null)
    const capGrant = risky ? undefined : this.capabilities.granted(input.tool, needed, input.scope)
    if (capGrant === undefined) return undefined
    return autoResolution(
      `auto: capability grant ${capGrant.capability.kind} for tool "${input.tool}" (granted ${new Date(capGrant.grantedAt).toISOString()}).`,
      capGrant.source === 'user' ? 'user-instruction' : 'approval-click',
    )
  }

  /**
   * An unparseable command can never reach the class default as auto — at
   * ANY tier, including the strict table where most classes are auto. The
   * promise is "never auto-allow what cannot be parsed": a variable, a command
   * substitution or a `-c` payload hides the effect, so the class the parser
   * picked (often read-only for `echo $HOME`) is not evidence of safety. User-
   * sourced authority above still covers it — the user approved that exact
   * string — but the class default alone cannot.
   * The rule tool carries no `command` string, so classify() marks every
   * rule-write call opaque — but there is nothing to parse: the rule's own
   * action/target/effect arguments are the payload. The opaque floor must
   * not fire for it, or the ask reason reads "the command cannot be parsed
   * ()" instead of the rule-write explanation (Pass 2, 2026-12-26).
   */
  private opaqueFloor(input: PolicyInput): Resolution | undefined {
    if (input.opaque !== true || input.cls === 'rule-write') return undefined
    const reason = `ask: the command cannot be parsed (${input.command}), so its effect is unknown. The class default cannot auto-allow what the parser cannot read.`
    return {
      mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason },
      agentReason: `the command cannot be parsed (${input.command}), so its effect is unknown. The class default cannot auto-allow what the parser cannot read.`,
      hint: ESCALATE_HINT,
    }
  }

  /**
   * Destructive is scoped by where it lands. Deleting inside the workspace is
   * ordinary work the sandbox already covers, so `rm build/` runs. The same
   * command aimed at the home root, `/`, or anything outside the workspace is
   * escalation territory, not a silent block.
   */
  private destructiveInsideWorkspace(input: PolicyInput): Resolution | undefined {
    if (input.cls !== 'destructive' || input.insideWorkspace !== true) return undefined
    return autoResolution('auto: destructive inside the workspace, which the sandbox already covers.', 'class-default')
  }

  /**
   * Class default. `rule-write` can never be auto-allowed, whatever the table
   * says: the agent may propose a rule, only a confirmed call writes one.
   */
  private classDefault(input: PolicyInput, risky: boolean): Resolution {
    if (input.cls === 'rule-write') {
      const reason = 'rule-write: a rule is written only by a confirmed call. This class cannot be set to auto.'
      return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, hint: ESCALATE_HINT }
    }
    const mode = risky ? 'ask' : this.table[input.cls] ?? 'ask'
    if (risky) {
      const reason = `ask: ${input.command} is a risky network operation (force/delete push, repo delete, install/publish, host-mounting container, cloud delete). The LLM reviewer decides.`
      return { mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason }, agentReason: 'risky network operation: it is not auto-allowed.', hint: ESCALATE_HINT }
    }
    // A class the user set to deny is not a wall: it becomes an escalation, so the
    // user can still approve this one call. Only the secrets tier and a user deny
    // rule block outright, and both say so in their hint.
    if (mode === 'deny') {
      const reason = `ask: class "${input.cls}" is set to deny, so this needs the user's decision.`
      return {
        mode: 'ask', reason, provenance: 'class-default', displayReason: { en: reason },
        agentReason: `class "${input.cls}" is set to deny, so it is not auto-allowed.`,
        hint: ESCALATE_HINT,
      }
    }
    // `exec` means "the parser cannot tell what this does". A command that reaches
    // the class default as `exec` has already been shown to stay inside the workspace
    // and touch no network, no secrets and nothing destructive — a stricter class
    // would have won. The sandbox already covers exactly that, so the plugin must not
    // be stricter than the sandbox: `npm test` runs without a prompt. An unparseable
    // command (variables, substitution, a `bash -c "..."` payload) stays ask, because
    // the payload is invisible here. A user-set exec mode always wins over this.
    if (input.cls === 'exec' && mode === 'ask' && input.opaque !== true) {
      return autoResolution('auto: parsed command, no boundary crossed — the sandbox already covers it.', 'class-default')
    }
    const reason = mode === 'auto'
      ? `auto: class "${input.cls}" is auto-allowed by the mode table.`
      : `ask: class "${input.cls}" requires a decision.`
    return {
      mode, reason, provenance: 'class-default', displayReason: { en: reason },
      agentReason: mode === 'ask' ? `class "${input.cls}" is not auto-allowed.` : undefined,
      hint: ESCALATE_HINT,
    }
  }
}
