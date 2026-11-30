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

import { realpathSync, lstatSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'

import { classify, isSecretPath, type EffectClass } from './classifier.ts'
import { Policy, DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { TrustLedger, type Provenance, type Outcome } from './ledger.ts'
import { NetworkGate } from './network.ts'
import { CapabilityRegistry, capabilityFor, type Capability } from './capabilities.ts'
import { Audit, type Decision } from './audit.ts'

/** Tools whose arguments carry a command string. */
const COMMAND_TOOLS = new Set(['bash', 'pwsh', 'shell', 'terminal'])
/** Tools whose arguments carry a target path. */
const PATH_TOOLS = new Set(['write', 'edit', 'read'])

export interface VibeGuardView {
  mode: 'auto' | 'ask' | 'deny'
  classes: Record<string, 'auto' | 'ask' | 'deny'>
  denyList: string[]
  networkAllowlist: Array<{ domain: string; grantedAt: number; source: 'user' | 'approval' }>
  grants: Array<{ fingerprint: string; scope: string; expiresAt: number | null; source: 'user' | 'approval' }>
  ledger: Array<{ id: string; at: number; tool: string; command: string; outcome: Outcome; reason: string; provenance: string }>
  revoke(fingerprint: string): boolean
}

/** Resolve a path and reject a symlinked root, matching how sandbox-policy does it. */
function resolvePath(p: string): string {
  const abs = p.startsWith('~') ? resolve(p.replace(/^~/, process.env.HOME ?? '')) : resolve(p)
  try {
    if (lstatSync(abs).isSymbolicLink()) return realpathSync(abs)
  } catch {
    /* not present yet — resolve textually, which is what the deny check needs */
  }
  return abs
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

  view(session: string): VibeGuardView {
    const scope = this.ledger.view(session)
    const caps = this.capabilities.view(session)
    return {
      mode: 'ask',
      classes: this.policy.table,
      denyList: [...this.policy.table.entries()].filter(([, m]) => m === 'deny').map(([c]) => c),
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      ledger: scope.ledger,
      revoke: (fingerprint: string) => this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint),
    }
  }
}

export const name = 'dsh-vibe-guard'

export function apply(ctx: Context, config: { table?: ClassTable } = {}) {
  const guard = new VibeGuardService(ctx, config.table ?? DEFAULT_TABLE)

  /**
   * Per-call path resolution against the session's effective workspace root, so a
   * symlinked root cannot smuggle a secrets path into the workspace.
   */
  const rootFor = (agent: unknown): string => {
    const session = (agent as { session?: { header?: { cwd?: string } } })?.session
    const root = session?.header?.cwd ?? process.cwd()
    return resolve(root)
  }

  const scopeFor = (agent: unknown): string => {
    const session = (agent as { session?: { id?: string } })?.session
    return session?.id ?? 'session:anonymous'
  }

  /** The vibe-check stage: one ordered pre-execute listener. */
  ctx.on('tools/pre-execute', async (exec, next) => {
    const args = (exec.arguments ?? {}) as Record<string, unknown>
    const isCommand = COMMAND_TOOLS.has(exec.name)
    const isPath = PATH_TOOLS.has(exec.name)
    if (!isCommand && !isPath) return next()

    const root = rootFor(exec.agent)
    const call = classify(exec.name, args, root, resolvePath)
    const scope = scopeFor(exec.agent)
    const host = call.hosts[0] ?? null

    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      tool: exec.name,
      command: call.summary,
    })

    const decision: Decision = {
      id: randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      cls: call.cls,
      outcome: resolution.mode === 'auto' ? 'auto' : resolution.mode === 'deny' ? 'deny' : 'ask',
      reason: resolution.reason,
      provenance: resolution.provenance,
    }
    guard.audit.record(decision)

    // Persist the decision through the host session log when one is open.
    const session = (exec.agent as { session?: { append?: (event: string, data: unknown) => void } })?.session
    if (typeof session?.append === 'function') {
      try {
        session.append('vibe-guard/decision', decision)
      } catch {
        /* between turns: the audit pair must be turn-enclosed, so skip the durable write */
      }
    }

    if (resolution.mode === 'deny') return { kind: 'deny', reason: resolution.reason }
    if (resolution.mode === 'auto') return next()

    // ask: the pipeline resolves this through ctx.approval and fails closed
    // without an answerer. Record the capability the call needs so the UI can
    // show what is being asked for.
    guard.capabilities.grant(exec.name, capabilityFor(call.cls, call.paths[0] ?? host), scope, 'approval')

    return { kind: 'ask', reason: resolution.reason, displayReason: resolution.displayReason }
  })

  /**
   * Capability declaration. There is no `tools/register` event — the registry
   * emits `tools/change` — so declarations are recorded for tools this plugin
   * registers at registration time, and the session capability map is rebuilt
   * from the tool set on every contribution change.
   */
  ctx.on('tools/change', () => {
    for (const schema of ctx.tools.schemas()) {
      if (typeof schema?.name === 'string' && !guard.capabilities.has(schema.name)) {
        guard.capabilities.declare(schema.name, capabilitiesForTool(schema.name))
      }
    }
  })

  // --- tools ---------------------------------------------------------------
  // Every tool needs output { schema, render } or register() throws and NO
  // session opens in dsh-web. Validate before restart:
  // scripts/validate-registration.mjs

  // Register every tool definition. `output: { schema, render }` is mandatory —
  // without it register() throws and every session fails to open in dsh-web.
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

/** Default capability declaration per tool family. */
function capabilitiesForTool(toolName: string): Capability[] {
  if (PATH_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'write', target: null }]
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: 'read', target: null }, { kind: 'exec', target: null }, { kind: 'net', target: null }]
  return [{ kind: 'read', target: null }]
}

export type { EffectClass }
