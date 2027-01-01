import { Service, type Context } from '@deepseek-ai/cordis'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import { dirname } from 'node:path'
import { writeFileSync, mkdirSync } from 'node:fs'
import { VibeGuard, type VibeGuardView } from '../guard/index.ts'
import type { ClassTable } from '../policy/index.ts'
import { RuleStore, type SourceCheck } from '../rules.ts'
import { RulesheetStore } from '../rulesheet-store.ts'
import { UserTextTracker } from '../user-text.ts'
import type { Tier } from '../tier.ts'
import { TIER_FILE } from '../paths.ts'
import { logWarn } from '../log.ts'

export class VibeGuardService extends Service {
  static inject = ['sessions', 'approval', 'sessionProjections']

  readonly core: VibeGuard

  constructor(
    ctx: Context,
    table: ClassTable,
    rulesFile: string | null = null,
    isUserText: SourceCheck = () => true,
    userText: UserTextTracker | null = null,
    rulesheetFile: string | null = null,
  ) {
    super(ctx, 'vibeGuard')
    this.core = new VibeGuard(table, new RuleStore(rulesFile, isUserText), userText, new RulesheetStore(rulesheetFile))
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
    // Per-session: switching the tier in one session must not silently change
    // what another session enforces. The file stores the DEFAULT for sessions
    // that have no tier of their own yet (what a restart restores).
    this.core.applyTier(tier, sessionId)
    // Off must not touch the host knobs: the user's own pick (full access, read-only) stays.
    if (tier !== 'auto') {
      this.persistTier(tier)
      return
    }
    const sessions = (this.ctx as { sessions?: { get?: (id: string) => unknown } }).sessions
    let session: unknown
    try { session = sessions?.get?.(sessionId) } catch { return } // draft screen: no session yet
    if (session === undefined || session === null) return // plugin state only; no Session to move the knobs on
    setApprovalPolicy(session as never, 'ask')
    setSandboxMode(session as never, 'workspace-write')
    // B13: persist only AFTER the knobs moved. Writing the tier file first let a
    // failed knob move leave the restart-default claiming a tier the session
    // never enforced.
    this.persistTier(tier)
  }

  private persistTier(tier: Tier): void {
    try { mkdirSync(dirname(TIER_FILE), { recursive: true, mode: 0o700 }); writeFileSync(TIER_FILE, JSON.stringify({ tier }), { mode: 0o600 }) } catch (e) { logWarn('tier', `could not persist the tier to ${TIER_FILE} — a restart will fall back to the default`, e) }
  }
}
