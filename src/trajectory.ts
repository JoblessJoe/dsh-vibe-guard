/**
 * Trajectory sink: writes every guard decision and state change into the dsh
 * SESSION LOG as an `ignorable` plugin record (`plugin:dsh-vibe-guard/<kind>`).
 * Records never enter the model surface and never render as chat; they sit in
 * the trajectory next to the tool calls they explain, and fork/resume carry
 * them. Telemetry (telemetry.ts) is the second copy.
 *
 * Fail-soft by construction: no session, no `appendPluginRecord` on this host,
 * a brand-check failure or a bad payload all end in one warning and a no-op —
 * a record write can never change a permission decision.
 *
 * @module dsh-vibe-guard/trajectory
 */

/** Append function shape: (session, type, data) → seq. */
export type AppendRecord = (session: unknown, type: string, data: unknown) => unknown

import { redactValue } from './redact.ts'
import { logWarn, errText } from './log.ts'

export const RECORD_PREFIX = 'plugin:dsh-vibe-guard/'

/**
 * Load `appendPluginRecord` from the host's session package. It must come from
 * the SAME module copy as the Session instances (the append is brand-checked
 * through a private field), so resolve it at runtime from the host's package
 * instead of bundling one. Null when the host predates the API.
 */
export async function loadAppendRecord(): Promise<AppendRecord | null> {
  try {
    const mod = await import('@deepseek-ai/dsh-session') as { appendPluginRecord?: AppendRecord }
    return typeof mod.appendPluginRecord === 'function' ? mod.appendPluginRecord : null
  } catch (e) {
    logWarn('trajectory', 'could not load appendPluginRecord from @deepseek-ai/dsh-session — decisions stay in telemetry only', e)
    return null
  }
}

export class Trajectory {
  private warned = false
  /** Records written / dropped, for the status tool and tests. */
  written = 0
  dropped = 0
  /** Why records were dropped (no session / no host API), for the status tool. */
  droppedNoSession = 0

  constructor(
    private readonly sessionOf: (sessionId: string) => unknown,
    private append: AppendRecord | null,
    private readonly warn: (message: string) => void = (m) => console.warn(m),
  ) {}

  /** Late binding: the loader is async, the plugin wiring is not. */
  bind(append: AppendRecord | null): void { this.append = append }

  /** One record of `kind` (`decision`, `review`, `state`, …) in `sessionId`'s log. Never throws. */
  record(kind: string, sessionId: string | null | undefined, data: Record<string, unknown>): boolean {
    if (this.append === null || sessionId === null || sessionId === undefined || sessionId === '') {
      this.dropped++
      if (this.append !== null) this.droppedNoSession++
      return false
    }
    try {
      const session = this.sessionOf(sessionId)
      if (session === undefined || session === null) { this.dropped++; return false }
      this.append(session, `${RECORD_PREFIX}${kind}`, redactValue(data))
      this.written++
      return true
    } catch (e) {
      this.dropped++
      if (!this.warned) {
        this.warned = true
        try { this.warn(`[vibe-guard] trajectory: record write failed (${errText(e)}) — decisions stay in telemetry only`) } catch { /* nothing left */ }
      }
      return false
    }
  }
}
