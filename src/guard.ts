/**
 * The policy core. Plain classes, no cordis dependency — the plugin entry
 * (src/index.ts) is the only file that touches the harness runtime, so the
 * decision path can be driven against the real tools pipeline in tests.
 *
 * @module dsh-vibe-guard/guard
 */

import { Policy, DEFAULT_TABLE, OFF_TABLE, type ClassTable } from './policy.ts'
import { TrustLedger, type Outcome, type Provenance } from './ledger.ts'
import { NetworkGate } from './network.ts'
import type { Reflector } from './reflect.ts'
import { CapabilityRegistry, type Capability } from './capabilities.ts'
import { SECRET_PREFIXES, type ClassifiedCall } from './classifier.ts'
import { isMemoryPath } from './memory.ts'
import { Audit, type Decision } from './audit.ts'
import { RuleStore, type Rule } from './rules.ts'
import type { UserTextTracker } from './user-text.ts'

/** Tools whose arguments carry a command string. */
export const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
export const PATH_TOOLS = new Set(['write', 'edit', 'read'])

/**
 * The scope the status tool reads. The audit is keyed by the real Session id, so
 * defaulting to 'current' made the decision log read as empty for every call — the
 * tool can read its own execution context instead of hoping the agent passes its id.
 */
export function statusScope(args: Record<string, unknown>, exec?: { agent?: { session?: { id?: string } } }): string {
  return typeof args.session === 'string' ? args.session : (exec?.agent?.session?.id ?? 'current')
}

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  /** The secrets deny tier as paths, not as the word "secrets". */
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  capabilityGrants: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; grantedAt: number; expiresAt: number | null; source: 'user' | 'approval' }>
  pending: Array<{ tool: string; capability: { kind: string; target: string | null }; scope: string; at: number }>
  /** User rules: confirmed ones are authority, proposed ones are only a request. */
  rules: Rule[]
  ledger: Array<{ id: string; at: number; tool: string; command: string; fingerprint: string; outcome: Outcome; reason: string; provenance: string }>
  decisions: Array<{ id: string; at: number; session: string; tool: string; command: string; fingerprint: string; cls: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}

/** Default capability declaration per tool family. */
export function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  return [{ kind: 'read', target: null }]
}

export class VibeGuard {
  readonly ledger = new TrustLedger()
  readonly network = new NetworkGate()
  readonly capabilities = new CapabilityRegistry()
  readonly audit = new Audit()
  /**
   * Local telemetry sink (telemetry.ts). Null = off (default). When set, every
   * audit decision and lifecycle event is persisted to a local SQLite DB for
   * later analysis. Fail-safe: a broken sink never affects decisions.
   */
  telemetry: import('./telemetry.ts').Telemetry | null = null
  /**
   * Token usage of the LAST reviewer call, set by the reviewer closure right
   * before it returns and read by the gate to attach to the reviewer-verdict
   * event. Null = no usage reported (route error, aborted, or no usage chunk).
   */
  reviewerUsage: { input: number; output: number; total: number; cacheRead: number | null } | null = null
  /** User rules. Only a confirmed call writes one; the store is the only writer. */
  readonly rules: RuleStore
  /** The user's own words, so a rule's text is the user's wording, not the paraphrase. */
  readonly userText: UserTextTracker | null
  /**
   * The agent's memory roots (discovered at startup, extended by the plugin
   * config). Calls whose every resolved path lives under one of them are never
   * blocked — BUG-35: a blocked memory write silently loses knowledge.
   */
  memoryRoots: string[] = []
  /** Reflect + escalate. Null = off (soft blocks go straight to the user). */
  reflect: Reflector | null = null
  /**
   * Auto-approval config. Null = off. When set and enabled, the gate consults the
   * reviewer automatically at ask time for the configured classes — the model is
   * only invoked on calls the deterministic gate already flagged.
   */
  autoReview: { enabled: boolean; classes: Set<string> } | null = null
  /**
   * scope → the in-flight execution, so the reviewer can reach the session's model
   * route (and the auto-fire path can hand it over without a tool round trip).
   */
  readonly execByScope = new Map<string, any>()
  /** True while the host sandbox is the Vibe Guard preset (workspace-write). Any other pick (full access, read-only) is the user's own, so the guard stands down. */
  hostIsPreset: (sessionId: string) => boolean = () => true
  readonly policy: Policy
  /** callId → the open request, so the answerer can map a decision back to the exact parsed command, capability and host. */
  readonly requestsByCall = new Map<string, { tool: string; capability: Capability; scope: string; host: string | null; fingerprint: string; ruleId?: string; escalate?: string }>()
  /** callId → the rule that call proposed, so the confirmed call can be written. */
  readonly rulesByCall = new Map<string, string>()
  /**
   * callId → the raw command text and class of every classified call. Host-side
   * escalations (sandbox_permissions on bash/fs) reach the approval waterfall
   * WITHOUT a vibe-guard ask, so the answerer needs this to review the actual
   * command instead of the agent's one-line justification. Capped: oldest entry
   * drops first.
   */
  readonly commandByCall = new Map<string, { command: string; cls: string; scope: string; fingerprint: string }>()

  constructor(table: ClassTable = DEFAULT_TABLE, rules: RuleStore | null = null, userText: UserTextTracker | null = null) {
    this.rules = rules ?? new RuleStore()
    this.userText = userText
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table, this.rules)
  }

  /** Revoke a grant, a capability grant, or a rule. A rule is revoked by its id. */
  revoke(fingerprint: string): boolean {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint) || this.rules.revoke(fingerprint)
  }

  /** A rule is revoked by id, and only through the user's own action. */
  revokeRule(id: string): boolean {
    return this.rules.revoke(id)
  }

  /**
   * True when this call is a memory write: it touches the agent's own memory
   * without carrying anything stricter through it. Memory writes are never
   * blocked (BUG-35): not by the class table, not by a user deny rule, not by
   * the secrets filename heuristic — a memory file named `token.md` is a note,
   * not a credential store.
   *
   * The edges: destructive (deleting memory is a different act) and network
   * (memory flowing OUT is exfiltration) keep their gating; `exec` runs unseen
   * code; an opaque command's paths are not evidence. A `secrets` class passes
   * only when every path is memory — then it is the filename heuristic firing
   * on a note; a real secret path (`cat ~/.ssh/id_rsa | tee memory/x.md`)
   * keeps the tier.
   */
  isMemoryWrite(call: ClassifiedCall): boolean {
    if (this.memoryRoots.length === 0 || call.opaque || call.paths.length === 0) return false
    if (!['read-only', 'workspace-write', 'outside-workspace', 'secrets'].includes(call.cls)) return false
    if (call.cls === 'secrets') return call.paths.every((p) => isMemoryPath(p, this.memoryRoots))
    return call.paths.some((p) => isMemoryPath(p, this.memoryRoots))
  }

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    const caps = this.capabilities.view(session)
    const rules = this.rules.view(session)
    return {
      mode: this.currentTier(),
      classes: this.policy.table,
      // Secrets prefixes plus the user's confirmed deny / never-read targets: the
      // deny tier is what a rule can add to, never what it can lift.
      denyList: [...SECRET_PREFIXES, ...rules.filter((r) => r.confirmed && r.effect !== 'allow' && r.target !== null).map((r) => r.target as string)],
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      capabilityGrants: caps.grants,
      pending: caps.pending,
      rules,
      ledger: scope.ledger,
      decisions: this.audit.view(session),
      revoke: (fingerprint: string) => this.revoke(fingerprint),
    }
  }

  /**
   * The tier the user sees. It is the classifier's effective stance, not a
   * permission preset name — a plugin cannot contribute a named preset
   * (`auto` is reserved for the Auto integration, `custom` cannot be persisted).
   */
  /** The tier the user selected. Reported as-is: the secrets deny tier is not the mode. */
  private tier: 'auto' | 'ask' = 'auto' // `ask` = Vibe Guard off

  /**
   * Apply a tier to the class table. The secrets deny tier is never lifted.
   *
   * `auto` = the steer table (pause once on dangerous, never fully silent); `ask` = the strict
   * table, i.e. Vibe Guard off. There is no deny tier: only the secrets class denies.
   */
  applyTier(tier: 'auto' | 'ask'): VibeGuardView {
    this.tier = tier
    for (const cls of Object.keys(this.policy.table)) {
      // secrets is never lifted; rule-write can never be auto, so a tier change
      // must not make the rule tool self-approving.
      if (cls === 'secrets' || cls === 'rule-write') continue
      // A `deny` tier is the headless stance: the approval policy is `never`, so a
      // class that would ask has nobody to answer it. The table still says ask — the
      // policy resolves it — because a deny here is an escalation, not a silent block.
      this.policy.table[cls as keyof typeof this.policy.table] = (tier === 'ask' ? OFF_TABLE : DEFAULT_TABLE)[cls as keyof ClassTable]
    }
    return this.view('current')
  }

  currentTier(): 'auto' | 'ask' {
    return this.tier
  }
}
