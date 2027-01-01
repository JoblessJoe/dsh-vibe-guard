import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { Telemetry, type TelemetryConfig } from '../telemetry/telemetry.ts'

/**
 * Local telemetry (OFF by default; `telemetry.enabled: true` opts in): persist every decision and lifecycle
 * event to a local SQLite DB for later analysis. Nothing is uploaded; the DB
 * stays on this machine and is never part of the published package. Set up
 * LAST so the startup event sees the final tier and auto-review config.
 * Registered as an effect so the SQLite handle is closed on plugin unload —
 * an open handle keeps the process alive and leaks per hot-swap (review B10).
 */
export function installTelemetry(ctx: Context, core: VibeGuard, config: { telemetry?: TelemetryConfig; tools?: boolean }): void {
  if (config.telemetry?.enabled !== true) return
  ctx.effect(() => {
    core.telemetry = new Telemetry(config.telemetry?.dbPath, config.telemetry?.retentionDays)
    // R16: the first write failure is said out loud (every session's next tool result + trajectory), not only counted.
    core.telemetry.onFailure = (m) => {
      core.notifyAll(`[vibe-guard] ${m}`)
      try { core.trajectory?.record('event', null, { kind: 'telemetry-failure', message: m }) } catch { /* nothing left */ }
    }
    core.telemetry.event('startup', null, {
      version: readPackageVersion(),
      dbPath: core.telemetry.dbPath,
      tier: core.currentTier(),
      autoReview: core.autoReview === null ? null
        : { enabled: core.autoReview.enabled, classes: [...core.autoReview.classes] },
      memoryRoots: core.memoryRoots.length,
      tools: config.tools !== false,
    })
    return () => {
      core.telemetry?.close()
      core.telemetry = null
    }
  }, 'dsh-vibe-guard.telemetry')
}

function readPackageVersion(): string | null {
  try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version } catch { return null /* optional */ }
}
