import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { resolvePath } from '../classifier/index.ts'
import { discoverMemoryRoots } from '../memory.ts'
import { logWarn } from '../log.ts'
import { warnHost } from './host-logging.ts'

/**
 * The agent's memory roots: config first, then the known conventions. Writes
 * under any of them are never blocked by the guard (BUG-35). Discovery only
 * sees directories that exist; the config list covers setups with no
 * convention (a custom memory dir, a second machine).
 */
export function installMemoryRoots(ctx: Context, core: VibeGuard, configuredRoots: string[] | undefined): void {
  core.memoryRoots = discoverMemoryRoots(configuredRoots ?? [])
  core.rescanMemoryRoots = () => {
    const fresh = discoverMemoryRoots(configuredRoots ?? [])
    const added = fresh.filter((r) => !core.memoryRoots.includes(r))
    if (added.length > 0) logWarn('memory', `memory roots rescanned — new: ${added.join(', ')}`)
    return fresh
  }
  warnAboutUncoveredMemoryRoots(ctx, core)
}

/**
 * Startup diagnostic (BUG-35): the guard lets memory writes through, but the
 * HOST fence only permits the workspace + /tmp + additionalWritableRoots. When
 * a memory root is not inside the deployment's grant list, say so once per
 * startup with the exact fix, so the gap is visible in the log before an agent
 * hits the block. Prefix-based: a granted parent covers everything under it.
 */
function warnAboutUncoveredMemoryRoots(ctx: Context, core: VibeGuard): void {
  try {
    const granted: readonly string[] = (ctx as any).sandboxPolicy?.additionalWritableRoots ?? []
    const uncovered = core.memoryRoots.filter(
      (r) => !granted.some((g) => r === g || r.startsWith(resolvePath(g) + '/')),
    )
    if (uncovered.length === 0) return
    // Roll every claude-memory project dir up to its shared parent: one grant
    // line covers all of them instead of sixty.
    const marker = '/.claude/projects/'
    const suggested = new Set(uncovered.map((r) => {
      const i = r.indexOf(marker)
      return i >= 0 ? r.slice(0, i + marker.length - 1) : r
    }))
    const lines = [...suggested].sort().map((r) => `  additionalWritableRoots:\n    - ${r}`).join('\n')
    warnHost(ctx, `vibe-guard: memory writes are allowed by the guard, but the host sandbox (workspace-write) only permits the workspace, /tmp and additionalWritableRoots. These memory roots are not covered — add the lines below to the sandbox-policy row of your profile's cordis.patch.yml, then restart:\n${lines}`)
  } catch { /* no sandbox-policy service (tui/headless): nothing to compare against */ }
}

/** Whether the host sandbox's extra writable roots cover every memory root (null when there are none). */
export function sandboxCoversMemoryRoots(ctx: Context, core: VibeGuard): boolean | null {
  // The diagnostic for the one thing the guard cannot grant: the HOST sandbox
  // only lets workspace-write through the workspace plus the deployment's
  // `additionalWritableRoots`.
  let granted: readonly string[] | undefined
  try { granted = (ctx as any).sandboxPolicy?.additionalWritableRoots } catch { /* no policy service (tui/headless) */ }
  // Same prefix rule as the startup diagnostic: a granted parent covers
  // everything under it (the warning suggests the rolled-up parent).
  return core.memoryRoots.length === 0 ? null
    : core.memoryRoots.every((r) => (granted ?? []).some((g) => {
      const gp = resolvePath(g)
      return r === gp || r.startsWith(gp + '/')
    }))
}
