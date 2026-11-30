/**
 * dsh-vibe-guard — the middle permission tier between workspace-write and
 * danger-full-access.
 *
 * Policy layer only: no core changes, no new sandbox backend, no named permission
 * preset (`custom` and `auto` are reserved names in the permission-presets config
 * table and custom presets cannot be persisted). It layers on the two real knobs —
 * `workspace-write` + `ask` — and adds four things dsh does not have:
 *
 *   1. a command classifier as a `tools/pre-execute` listener (the vibe-check stage),
 *   2. a hard secrets deny tier that no allow rule or hook can override,
 *   3. default-deny network gating with a per-session domain allowlist,
 *   4. per-tool capability declarations with per-session grants,
 *   plus an append-only, agent-unwritable trust ledger where "always allow" is
 *   scoped to the exact parsed command, not a glob.
 *
 * @module dsh-vibe-guard
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

import { Policy, DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { TrustLedger, type Outcome, type Provenance } from './ledger.ts'
import { NetworkGate } from './network.ts'
import { CapabilityRegistry, type Capability } from './capabilities.ts'
import { Audit, type Decision } from './audit.ts'
import { createGate, PATH_TOOLS } from './gate.ts'
import { TOOL_DEFINITIONS } from './tools.ts'

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  ledger: Array<{ id: string; at: number; tool: string; command: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}

/** Default capability declaration per tool family. */
function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (toolName === 'bash' || toolName === 'pwsh' || toolName === 'shell' || toolName === 'terminal') {
    return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  }
  return [{ kind: 'read', target: null }]
}

export class VibeGuardService extends Service {
  readonly ledger = new TrustLedger()
  readonly network = new NetworkGate()
  readonly capabilities = new CapabilityRegistry()
  readonly audit = new Audit()
  readonly policy: Policy

  constructor(ctx: Context, table: ClassTable = DEFAULT_TABLE) {
    super(ctx, 'vibeGuard')
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table)
  }

  revoke(fingerprint: string): boolean {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint)
  }

  /**
   * Move the two real knobs. Vibe Guard never contributes a named preset: `auto`
   * is reserved for the Auto integration and `custom` cannot be persisted, so the
   * picker legitimately reads `custom` for this combo.
   */
  apply(session: unknown, tier: 'auto' | 'ask' | 'deny'): void {
    // `auto` here means "the classifier decides and only asks when it must" — the
    // knobs themselves stay workspace-write + ask, which is the only pair a plugin
    // can drive. A tier of `deny` is the headless stance: approval policy `never`,
    // so every ask resolves to a deterministic rejection.
    setApprovalPolicy(session as never, tier === 'deny' ? 'never' : 'ask')
    setSandboxMode(session as never, 'workspace-write')
  }

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    return {
      mode: this.policy.table['exec'] === 'auto' ? 'auto' : 'ask',
      classes: this.policy.table,
      denyList: [...this.policy.table.entries()].filter(([, m]) => m === 'deny').map(([c]) => c),
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      ledger: scope.ledger,
      revoke: (fingerprint: string) => this.revoke(fingerprint),
    }
  }
}

export const name = 'dsh-vibe-guard'

export function apply(ctx: Context, config: { table?: ClassTable } = {}) {
  const guard = new VibeGuardService(ctx, config.table ?? DEFAULT_TABLE)

  // 1. The vibe-check stage.
  ctx.on('tools/pre-execute', createGate(guard))

  // 2. Capability declaration. There is no `tools/register` event — the registry
  //    emits `tools/change` — so declarations are recorded for tools this plugin
  //    registers at registration time, and rebuilt from the tool set on change.
  ctx.on('tools/change', () => {
    for (const schema of ctx.tools.schemas()) {
      if (typeof schema?.name === 'string' && !guard.capabilities.has(schema.name)) {
        guard.capabilities.declare(schema.name, capabilitiesForTool(schema.name))
      }
    }
  })

  // Every tool needs output { schema, render } or register() throws and NO session
  // opens in dsh-web. Validated by scripts/validate-registration.mjs.
  const executes: Record<string, (args: Record<string, unknown>) => unknown> = {
    vibe_guard_status: (args) => {
      const scope = typeof args.session === 'string' ? args.session : 'current'
      const view = guard.view(scope)
      return {
        mode: view.mode,
        classes: view.classes,
        denyList: view.denyList,
        networkAllowlist: view.networkAllowlist,
        grants: view.grants,
        ledgerSize: view.ledger.length,
        decisions: guard.audit.view(scope).slice(-20),
      }
    },
    vibe_guard_revoke: (args) => ({
      revoked: guard.revoke(String(args.fingerprint ?? '')),
      fingerprint: String(args.fingerprint ?? ''),
    }),
  }

  for (const tool of TOOL_DEFINITIONS) {
    ctx.tools.register({ ...tool, execute: executes[tool.name] })
    guard.capabilities.declare(tool.name, capabilitiesForTool(tool.name))
  }

  return guard
}

export type { EffectClass, Decision, Provenance }
export { createGate, resolveAsk } from './gate.ts'
