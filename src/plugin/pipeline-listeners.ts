import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { createAnswerer, createDenialRewriter, createGate } from '../gate/index.ts'
import { capabilitiesForTool } from '../guard/index.ts'
import { guideText } from './agent-guide.ts'

/** The vibe-check stage and the voice rewriter on the tools pipeline. */
export function installToolPipeline(ctx: Context, core: VibeGuard): void {
  ctx.on('tools/pre-execute', createGate(core))
  // The voice rewriter (BUG-55): when the auto tier refused a call whose
  // approval the harness synthesized ("the user rejected tool X" — the
  // ApprovalOutcome union is reason-less), replace that text with the
  // classifier's own refusal, once.
  ctx.on('tools/post-execute', createDenialRewriter(core))
}

/**
 * Tell the agent WHAT its permission setting is and how the guard behaves.
 * Without this the agent never learns the setting exists, that standing rules
 * exist and the user can edit them, or that at the auto tier nothing ever
 * reaches the user as an approval prompt. The head is chosen from the tier
 * FILE at assembly time, so a restart-persisted tier is reflected; the body
 * is shared. The section is inert text — it changes no decision.
 */
export function installGuideSection(ctx: Context, core: VibeGuard): void {
  try {
    (ctx as any).systemPrompt.section({
      name: 'vibe-guard:rulesheet',
      order: 118,
      // The provider runs at every assembly, so the tier file (kept current by
      // service.applyTier's persist step) is re-read each time: a tier switch
      // shows up in the next prompt without re-registering the section. A live
      // per-session override is out of reach here (plugin scope, not per
      // session); the file is the deployment's standing tier.
      text: (assembleCtx?: unknown) => guideText(core, assembleCtx),
    })
  } catch { /* no systemPrompt service (older host / headless): the guide is optional */ }
}

/**
 * Answerer observer: the pipeline resolves `ask` through ctx.approval, so this
 * is the only seam that can see what was actually decided. It records the
 * decision and the domain grant, then delegates to the terminal answerer.
 * `prepend` is REQUIRED: the SDK server's forwarder (registered at boot,
 * before any plugin) answers by relaying to the UI and never calls next(),
 * so a normally-registered listener sits behind it and never fires. The
 * mobile plugin hit the same thing and documents it in its approvals.js.
 */
export function installAnswererObserver(ctx: Context, core: VibeGuard): void {
  ctx.on('approval/request', createAnswerer(core), { prepend: true })
}

/**
 * Capability declaration. There is no `tools/register` event — the registry
 * emits `tools/change` — so declarations are recorded for tools this plugin
 * registers at registration time, and rebuilt from the tool set on change.
 */
export function installCapabilityDeclarations(ctx: Context, core: VibeGuard): void {
  ctx.on('tools/change', () => {
    // dsh >= 0.4 dropped tools.schemas(); getAll() carries the same `name`
    for (const schema of ctx.tools.getAll?.() ?? ctx.tools.schemas?.() ?? []) {
      if (typeof schema?.name === 'string' && !core.capabilities.has(schema.name)) {
        core.capabilities.declare(schema.name, capabilitiesForTool(schema.name))
      }
    }
  })
}
