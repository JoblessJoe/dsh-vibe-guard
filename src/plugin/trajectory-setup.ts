import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { Trajectory, loadAppendRecord } from '../trajectory.ts'
import { warnHost } from './host-logging.ts'

/**
 * Trajectory sink: every decision and event is ALSO written into the dsh
 * session log as an ignorable plugin record (trajectory.ts). Always on — it is
 * part of the plugin being transparent, not an opt-in. Fail-soft: a host
 * without appendPluginRecord keeps telemetry as the only copy.
 */
export function installTrajectory(ctx: Context, core: VibeGuard): Trajectory {
  const trajectory = new Trajectory(
    (sessionId) => { try { return (ctx as any).sessions?.get?.(sessionId) } catch { return undefined } },
    null,
    (m) => {
      warnHost(ctx, m)
      core.notifyAll(m) // R16: a failing trajectory sink is announced once, in the chat, not only in the server log
    },
  )
  core.trajectory = trajectory
  void loadAppendRecord().then((fn) => {
    trajectory.bind(fn)
    if (fn === null) core.emit('trajectory-unavailable', null, { reason: 'host has no appendPluginRecord' })
  })
  return trajectory
}
