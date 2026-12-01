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
 * This file is the only one that touches the harness runtime: the policy core
 * (src/guard.ts) is plain classes so the decision path can be driven against the
 * real tools pipeline in tests.
 *
 * @module dsh-vibe-guard
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'

import { VibeGuard, capabilitiesForTool, type VibeGuardView } from './guard.ts'
import { DEFAULT_TABLE, type ClassTable } from './policy.ts'
import { createGate, createAnswerer } from './gate.ts'
import { buildRoutes } from './routes.ts'
import { TOOL_DEFINITIONS } from './tools.ts'
import { RuleStore, type SourceCheck } from './rules.ts'
import { UserTextTracker } from './user-text.ts'
import type { Decision, Outcome, Provenance } from './audit.ts'
import type { Tier } from './tier.ts'
import { join } from 'node:path'
import { homedir } from 'node:os'

export class VibeGuardService extends Service {
  static inject = ['sessions', 'approval', 'sessionProjections']

  readonly core: VibeGuard

  constructor(
    ctx: Context,
    table: ClassTable,
    rulesFile: string | null = null,
    isUserText: SourceCheck = () => true,
    userText: UserTextTracker | null = null,
  ) {
    super(ctx, 'vibeGuard')
    this.core = new VibeGuard(table, new RuleStore(rulesFile, isUserText), userText)
  }

  revoke(fingerprint: string): boolean {
    return this.core.revoke(fingerprint)
  }

  view(sessionId: string): VibeGuardView {
    return this.core.view(sessionId)
  }

  /**
   * Move the two real knobs. Vibe Guard never contributes a named preset: `auto`
   * is reserved for the Auto integration and `custom` cannot be persisted, so the
   * picker legitimately reads `custom` for this combo.
   *
   * `deny` is the headless stance — approval policy `never`, so every ask resolves
   * to a deterministic rejection. `auto` and `ask` both keep `workspace-write` +
   * `ask`; they differ only in the class table, which is plugin state.
   */
  apply(sessionId: string, tier: Tier): void {
    this.core.applyTier(tier)
    const sessions = (this.ctx as { sessions?: { get?: (id: string) => unknown } }).sessions
    const session = sessions?.get?.(sessionId)
    if (session === undefined) return // plugin state only; no Session to move the knobs on
    setApprovalPolicy(session as never, tier === 'deny' ? 'never' : 'ask')
    setSandboxMode(session as never, 'workspace-write')
  }
}

export const name = 'dsh-vibe-guard'
export const inject = ['tools', 'connection']

export function apply(ctx: Context, config: { table?: ClassTable; rulesFile?: string } = {}) {
  const rulesFile = config.rulesFile ?? join(homedir(), '.dsh', 'vibe-guard-rules.jsonl')
  const userText = new UserTextTracker()
  const service = new VibeGuardService(ctx, config.table ?? DEFAULT_TABLE, rulesFile,
    (sessionId, text) => userText.isUserText(sessionId, text), userText)
  const core = service.core

  // 0. The user's own words, as they enter the Session log. Only `source.kind ===
  //    'user'` counts — a rule written from a file, a tool result, or a web page is
  //    injected content and is rejected.
  ctx.on('session/event', (session: any, event: any) => {
    if (event?.type !== 'user/message') return
    userText.record(String(session?.id ?? ''), event.data)
  })

  // 1. The vibe-check stage.
  ctx.on('tools/pre-execute', createGate(core))

  // 2. Answerer observer: the pipeline resolves `ask` through ctx.approval, so this
  //    is the only seam that can see what was actually decided. It records the
  //    decision and the domain grant, then delegates to the terminal answerer.
  ctx.on('approval/request', createAnswerer(core))

  // 2. Capability declaration. There is no `tools/register` event — the registry
  //    emits `tools/change` — so declarations are recorded for tools this plugin
  //    registers at registration time, and rebuilt from the tool set on change.
  ctx.on('tools/change', () => {
    for (const schema of ctx.tools.schemas()) {
      if (typeof schema?.name === 'string' && !core.capabilities.has(schema.name)) {
        core.capabilities.declare(schema.name, capabilitiesForTool(schema.name))
      }
    }
  })

  // 3. Web routes — the /api channel is the only way the client half can read the
  //    host's state. A tui profile still gets the agent tools. The tier route must
  //    move the two real knobs through the service, not just the class table.
  const connection = ctx.get('connection') as any
  if (connection?.fetch?.register) {
    for (const route of buildRoutes(core, (sessionId, tier) => service.apply(sessionId, tier))) {
      ctx.effect(
        () => connection.fetch.register({
          path: route.path,
          methods: route.methods,
          requestBody: 'buffered',
          fetch: async (request: Request): Promise<Response> => {
            try {
              return await route.handle(request)
            } catch (error) {
              return new Response(JSON.stringify({ ok: false, code: 'internalError', error: String(error) }),
                { status: 500, headers: { 'content-type': 'application/json' } })
            }
          },
        }),
        `dsh-vibe-guard.route${route.path}`,
      )
    }
  }

  // Every tool needs output { schema, render } or register() throws and NO session
  // opens in dsh-web. Validated by scripts/validate-registration.mjs.
  const executes: Record<string, (args: Record<string, unknown>, exec?: any) => unknown> = {
    vibe_guard_status: (args) => {
      const scope = typeof args.session === 'string' ? args.session : 'current'
      const view = core.view(scope)
      return {
        mode: view.mode,
        classes: view.classes,
        denyList: view.denyList,
        networkAllowlist: view.networkAllowlist,
        grants: view.grants,
        capabilityGrants: view.capabilityGrants,
        pending: view.pending,
        ledgerSize: view.ledger.length,
        decisions: view.decisions.slice(-20),
      }
    },
    vibe_guard_revoke: (args) => ({
      revoked: core.revoke(String(args.fingerprint ?? '')),
      fingerprint: String(args.fingerprint ?? ''),
    }),
    // The body runs only after the user confirmed the call, so this is the
    // confirmed-call path. A rule the user did not write is rejected.
    vibe_guard_rule: (args, exec: any) => {
      const scope = exec?.agent?.session?.id ?? 'current'
      const callId = exec?.callId
      const id = callId !== undefined ? core.rulesByCall.get(callId) : undefined
      const rule = id !== undefined ? core.rules.view().find((r) => r.id === id) : undefined
      if (rule === undefined) return { ok: false, code: 'noRule' }
      if (!rule.confirmed) return { ok: false, code: 'notConfirmed' }
      return { ok: true, rule }
    },
  }

  for (const tool of TOOL_DEFINITIONS) {
    ctx.tools.register({ ...tool, execute: executes[tool.name] })
    core.capabilities.declare(tool.name, capabilitiesForTool(tool.name))
  }

  return service
}

export type { EffectClass, Decision, Provenance, Outcome, Tier, VibeGuardView }
export { createGate, createAnswerer } from './gate.ts'
export { resolvePath } from './classifier.ts'
export { VibeGuard } from './guard.ts'
