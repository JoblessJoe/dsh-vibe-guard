import { readFileSync } from 'node:fs'
import type { VibeGuard } from '../guard/index.ts'
import { TIER_FILE } from '../paths.ts'
import { logWarn } from '../log.ts'

/** Restore the tier the user last chose, so a restart keeps it. */
export function restoreSavedTier(core: VibeGuard): void {
  try {
    const saved = JSON.parse(readFileSync(TIER_FILE, 'utf8')).tier
    if (saved === 'auto' || saved === 'ask') {
      core.applyTier(saved)
      core.notifyAll(`[vibe-guard] Vibe Guard started in the "${saved}" tier (restored from the saved setting).`)
    }
  } catch (e) {
    // A missing file is the normal first run; anything else (torn JSON, permissions) is worth a line.
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') logWarn('tier', `could not read the saved tier from ${TIER_FILE} — using the default`, e)
  }
}
