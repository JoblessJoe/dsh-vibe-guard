import type { Context } from '@deepseek-ai/cordis'
import type { ClassTable } from '../policy/index.ts'
import { DEFAULT_TABLE } from '../policy/index.ts'
import { RULES_FILE } from '../paths.ts'
import { RULESHEET_FILE } from '../rulesheet-store.ts'
import { UserTextTracker } from '../user-text.ts'
import type { TelemetryConfig } from '../telemetry/telemetry.ts'
import type { AutoReviewConfig } from './auto-review-config.ts'
import { VibeGuardService } from './vibe-guard-service.ts'
import { routeLogsToHost } from './host-logging.ts'
import { installMemoryRoots } from './memory-roots.ts'
import { restoreSavedTier } from './saved-tier.ts'
import { installAutoReview } from './auto-review-setup.ts'
import { warnIfReviewModelUnknown } from './review-model-check.ts'
import { installTrajectory } from './trajectory-setup.ts'
import { installUserTextListener } from './user-text-listener.ts'
import { installHostSessionAccess } from './host-session-access.ts'
import { installAnswererObserver, installCapabilityDeclarations, installGuideSection, installToolPipeline } from './pipeline-listeners.ts'
import { installWebRoutes } from './web-routes.ts'
import { registerAgentTools } from './agent-tools.ts'
import { installTelemetry } from './telemetry-setup.ts'
import { registerUpdateHost } from 'dsh-update-kit/host'

export interface PluginOptions {
  table?: ClassTable
  rulesFile?: string
  rulesheetFile?: string
  tools?: boolean
  memoryRoots?: string[]
  autoReview?: AutoReviewConfig
  telemetry?: TelemetryConfig
}

/** Wire the whole plugin into the host context. Order matters where a later step reads an earlier one's state. */
export function apply(ctx: Context, config: PluginOptions = {}) {
  ctx.effect(() => registerUpdateHost(ctx), 'dsh-vibe-guard: update restart route')
  routeLogsToHost(ctx)
  const rulesFile = config.rulesFile ?? RULES_FILE
  const rulesheetFile = config.rulesheetFile ?? RULESHEET_FILE
  const userText = new UserTextTracker()
  const service = new VibeGuardService(ctx, config.table ?? DEFAULT_TABLE, rulesFile,
    (sessionId, text) => userText.isUserText(sessionId, text), userText, rulesheetFile)
  const core = service.core
  installMemoryRoots(ctx, core, config.memoryRoots)
  restoreSavedTier(core)

  const autoReviewCfg = config.autoReview ?? {}
  const { sessionRoutes, pinProjectRules } = installAutoReview(ctx, core, autoReviewCfg)
  warnIfReviewModelUnknown(ctx, autoReviewCfg)

  const trajectory = installTrajectory(ctx, core)
  installUserTextListener(ctx, core, userText, pinProjectRules, config.telemetry)
  installHostSessionAccess(ctx, core)
  installToolPipeline(ctx, core)
  installGuideSection(ctx, core)
  installAnswererObserver(ctx, core)
  installCapabilityDeclarations(ctx, core)
  installWebRoutes(ctx, core, (sessionId, tier) => service.apply(sessionId, tier), sessionRoutes)
  registerAgentTools(ctx, core, trajectory, config.tools !== false)
  installTelemetry(ctx, core, config)
  return service
}
