import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Tier } from './face.ts'
import type { NS } from './locales.ts'
import type { VibeGuardTabInjected } from './tab/index.ts'
import { api, getJson, postJson } from './host-api.ts'
import { refresh, storeFor } from './session-stores.ts'

/**
 * POST to the host and refresh the session's store on success. A network
 * failure (or a non-2xx) resolves to `false`, never throws — the callers'
 * failure feedback is skipped entirely by a throw (C1/C3).
 */
async function postThenRefresh(sessionId: SessionId, t: TranslateNS<typeof NS>, path: string, body: unknown): Promise<boolean> {
  try {
    const reply = await postJson(path, body)
    if (reply?.ok === true) await refresh(sessionId, t)
    return reply?.ok === true
  } catch {
    return false
  }
}

/** What the tab, its title and the chat-box dropdown get injected for one session. */
export function tabInjectFor(sessionId: SessionId, t: TranslateNS<typeof NS>): VibeGuardTabInjected {
  return {
    hooks: { vibeGuard: storeFor(sessionId, t) },
    host: { session: sessionId, get: getJson, post: postJson, url: api },
    revoke: (fingerprint: string) => postThenRefresh(sessionId, t, 'revoke', { session: sessionId, fingerprint }),
    setTier: (tier: Tier) => postThenRefresh(sessionId, t, 'tier', { session: sessionId, tier }),
    // The editable rulesheet: POST replaces all stored user sections; a non-2xx
    // (sanitization reject) resolves to false, never throws.
    saveRulesheet: (next: { allow: string[]; deny: string[]; environment: string[] }) => postThenRefresh(sessionId, t, 'rulesheet', next),
  } as VibeGuardTabInjected
}
