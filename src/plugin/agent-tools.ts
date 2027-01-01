import type { Context } from '@deepseek-ai/cordis'
import { capabilitiesForTool, statusScope, type VibeGuard } from '../guard/index.ts'
import { justifyToolCall } from '../gate/index.ts'
import { TOOL_DEFINITIONS } from '../tools.ts'
import type { Trajectory } from '../trajectory.ts'
import { logCounts } from '../log.ts'
import { sandboxCoversMemoryRoots } from './memory-roots.ts'

type ToolBody = (args: Record<string, unknown>, exec?: any) => unknown

/**
 * Register the agent-facing tools. `tools: false` keeps every hook (gates,
 * tiers, ledger, rules, routes) but skips registering them: their schemas cost
 * ~700 tokens on every request and go uncalled when the user manages the guard
 * from the Web UI instead of asking the agent.
 * Every tool needs output { schema, render } or register() throws and NO session
 * opens in dsh-web. Validated by scripts/validate-registration.mjs.
 */
export function registerAgentTools(ctx: Context, core: VibeGuard, trajectory: Trajectory, toolsEnabled: boolean): void {
  if (!toolsEnabled) return
  const executes = toolBodies(ctx, core, trajectory)
  for (const tool of TOOL_DEFINITIONS) {
    ctx.tools.register({ ...tool, execute: executes[tool.name] })
    core.capabilities.declare(tool.name, capabilitiesForTool(tool.name))
  }
}

function toolBodies(ctx: Context, core: VibeGuard, trajectory: Trajectory): Record<string, ToolBody> {
  return {
    vibe_guard_status: (args, exec?: any) => statusReport(ctx, core, trajectory, args, exec),
    vibe_guard_revoke: (args) => ({
      revoked: core.revoke(String(args.fingerprint ?? '')),
      fingerprint: String(args.fingerprint ?? ''),
    }),
    // The reviewer verdict is recorded against the exact command's fingerprint; the gate
    // honours it only for SOFT blocks, never for secrets or user deny rules. With
    // auto-review on, the gate reviews blocked calls automatically — this tool stays
    // as a manual "review this now": the verdict then rides the retry through
    // takeVerdict without a second model call.
    vibe_guard_justify: async (args, exec: any) =>
      justifyToolCall(core, args as any, exec),
    // Body runs only after the USER approved (the gate always asks for this tool).
    vibe_guard_escalate: () => ({ approved: true, next: 'Run the exact command again now; it passes once.' }),
    // The body runs only after the user confirmed the call, so this is the
    // confirmed-call path. A rule the user did not write is rejected.
    vibe_guard_rule: (args, exec: any) => {
      const callId = exec?.callId
      const id = callId !== undefined ? core.rulesByCall.get(callId) : undefined
      const rule = id !== undefined ? core.rules.view().find((r) => r.id === id) : undefined
      if (rule === undefined) return { ok: false, code: 'noRule' }
      if (!rule.confirmed) return { ok: false, code: 'notConfirmed' }
      return { ok: true, rule }
    },
    // The body runs only after the user confirmed the call: the answerer already
    // wrote the confirmed proposal through the store. Report the new state.
    vibe_guard_rulesheet: () => ({ ok: true, rulesheet: core.rulesheets.view() }),
  }
}

/** The `vibe_guard_status` report: the scope's view plus where the transparency records went. */
function statusReport(ctx: Context, core: VibeGuard, trajectory: Trajectory, args: Record<string, unknown>, exec?: any) {
  const scope = statusScope(args, exec)
  const view = core.view(scope)
  return {
    mode: view.mode,
    classes: view.classes,
    denyList: view.denyList,
    networkAllowlist: view.networkAllowlist,
    grants: view.grants,
    capabilityGrants: view.capabilityGrants,
    pending: view.pending,
    pendingNotices: core.pendingNoticeCount(scope),
    memoryRoots: core.memoryRoots,
    // The guard never blocks a memory write, but the host fence does unless
    // the memory roots are listed there — say so here instead of letting the
    // agent hit the block and guess why.
    sandboxCoversMemory: sandboxCoversMemoryRoots(ctx, core),
    ledgerSize: view.ledger.length,
    decisions: view.decisions.slice(-20),
    // Where the transparency records went: a nonzero `dropped` means decisions are
    // in telemetry only (no session / no host API).
    trajectory: { written: trajectory.written, dropped: trajectory.dropped, droppedNoSession: trajectory.droppedNoSession },
    telemetry: core.telemetry === null ? null : { path: core.telemetry.dbPath, ...core.telemetry.health() },
    warnings: logCounts().slice(-10),
  }
}
