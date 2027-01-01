import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { VibeGuardState, VibeGuardView } from './face.ts'
import type { NS } from './locales.ts'
import { getJson } from './host-api.ts'

/** One store per Session/Project; the tab and the picker read the same store. */
const stores = new Map<SessionId, SnapshotStore<VibeGuardState>>()

/**
 * R4: the focus refresh is BOUNDED to sessions the view has touched recently.
 * The stores Map remembers every session the tab or picker ever rendered for,
 * so refreshing all of them on every tab focus was one GET per KNOWN session —
 * with 20 sessions in a week that is 20 fetches per focus, most for tabs nobody
 * has open. A store touched within this window counts as visible/mounted in the
 * current view and is refreshed exactly as before; an untouched store stays
 * stale until the view renders it again (storeFor → refresh), which is the
 * moment its data becomes visible anyway.
 */
const TOUCH_WINDOW_MS = 10 * 60 * 1000
const lastTouched = new Map<SessionId, number>()

function touch(sessionId: SessionId): void {
  lastTouched.set(sessionId, Date.now())
}

/** True when the session's store was rendered within the touch window. */
function recentlyTouched(sessionId: SessionId): boolean {
  const at = lastTouched.get(sessionId)
  return at !== undefined && Date.now() - at <= TOUCH_WINDOW_MS
}

/** C1: validate the host shape BEFORE casting — a schema change or an error body
 *  must degrade to the error state, not crash the tab on `Object.values(undefined)`. */
function isView(x: unknown): x is VibeGuardView {
  return typeof x === 'object' && x !== null
    && typeof (x as VibeGuardView).mode === 'string'
    && typeof (x as VibeGuardView).classes === 'object'
    && Array.isArray((x as VibeGuardView).ledger)
}

/** Resolve the view for one Session through the host route. */
async function viewOf(sessionId: SessionId): Promise<VibeGuardView | null> {
  try {
    const body = await getJson(`state?session=${encodeURIComponent(sessionId)}`)
    const view = (body?.view ?? body) as unknown
    return isView(view) ? view : null
  } catch {
    return null
  }
}

export async function refresh(sessionId: SessionId, t: TranslateNS<typeof NS>): Promise<void> {
  const store = stores.get(sessionId)
  if (store === undefined) return
  const view = await viewOf(sessionId)
  store.set(view === null ? { view: null, error: t('error') } : { view, error: null })
}

export function storeFor(sessionId: SessionId, t: TranslateNS<typeof NS>): SnapshotStore<VibeGuardState> {
  touch(sessionId)
  let store = stores.get(sessionId)
  if (store === undefined) {
    store = createSnapshotStore<VibeGuardState>({ view: null, error: null })
    stores.set(sessionId, store)
    void refresh(sessionId, t)
  }
  return store
}

/** Republish every known session store. */
export function refreshAllStores(t: TranslateNS<typeof NS>): void {
  for (const sessionId of stores.keys()) void refresh(sessionId, t)
}

/** Republish only the stores the view rendered recently (R4). */
export function refreshRecentlyTouchedStores(t: TranslateNS<typeof NS>): void {
  for (const sessionId of stores.keys()) {
    if (!recentlyTouched(sessionId)) continue
    void refresh(sessionId, t)
  }
}

export function clearStores(): void {
  stores.clear()
  lastTouched.clear()
}
