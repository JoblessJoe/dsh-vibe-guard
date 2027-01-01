import type { Context } from '@deepseek-ai/cordis'
import type { VibeGuard } from '../guard/index.ts'
import { logWarn } from '../log.ts'

/** Teach the guard how to read session facts (sandbox mode, lineage, workspace root) from the host. */
export function installHostSessionAccess(ctx: Context, core: VibeGuard): void {
  core.hostIsPreset = (sessionId) => {
    try {
      const sp = (ctx as any).sandboxPolicy
      const session = (ctx as any).sessions?.get?.(sessionId)
      return ((session ? sp.overrideOf(session) : null) ?? sp.defaultMode) === 'workspace-write'
    } catch (e) { logWarn('host-sandbox', 'could not read the session sandbox mode — assuming workspace-write (guard stays on)', e); return true }
  }
  // Subagent lineage (2026-12-17): the gate walks `header.parentSession`
  // up to the closest ancestor that has user messages, so a subagent's blocked
  // call is reviewed against the user's actual task instead of being judged
  // blind ("no user request is visible" — 14 false blocks in one week).
  core.sessionById = (sessionId) => {
    try { return (ctx as any).sessions?.get?.(sessionId) } catch { return undefined }
  }
  // MED-3: the view needs the session's workspace root so `project`-scoped rules
  // (which key on the root) show in the tab like the rules they govern.
  core.sessionRoot = (sessionId) => {
    try { return (ctx as any).sessions?.get?.(sessionId)?.header?.cwd ?? null } catch { return null }
  }
}
