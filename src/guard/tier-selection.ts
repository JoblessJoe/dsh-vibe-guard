import { setCapped } from '../consts.ts'

export type TierName = 'auto' | 'ask'

/**
 * The tier the user selected, PER SESSION. The class table is global policy,
 * but the tier is a user pick: switching it in session A must not silently
 * change what session B enforces while B keeps the old host knobs. A session
 * with no entry falls back to the default (the last tier applied without a
 * session id — what a restart restores).
 */
export class TierSelection {
  private tiers = new Map<string, TierName>()
  private defaultTier: TierName = 'auto' // `ask` = Vibe Guard off

  /**
   * Apply a tier. Without a session id it becomes the DEFAULT for sessions
   * without their own entry (and clears per-session overrides — the restart
   * path); with one, it moves only that session. Secrets stay reviewable (ask)
   * and rule-write stays a confirmed call at every tier.
   *
   * BUG-80: `'current'` is the routes' "no session id" sentinel (a session the
   * picker has not named yet), NOT a session key. Passing it through used to
   * store a dead per-session entry under the literal key `'current'` while the
   * default tier stayed put — the picker showed one tier, the gate enforced
   * another. It now takes the default path, exactly like `undefined`.
   */
  apply(tier: TierName, sessionId?: string): void {
    if (sessionId === undefined || sessionId === 'current') {
      this.tiers.clear()
      this.defaultTier = tier
    } else {
      setCapped(this.tiers, sessionId, tier)
    }
  }

  current(sessionId?: string): TierName {
    return sessionId === undefined ? this.defaultTier : (this.tiers.get(sessionId) ?? this.defaultTier)
  }
}
