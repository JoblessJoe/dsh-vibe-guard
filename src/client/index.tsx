/**
 * Vibe Guard client half.
 *
 * One seat: the right-sidebar "Vibe Guard" tab, registered as a tab type plus the
 * two keyed seats (`sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`).
 * The HOST `/permission` command is NOT decorated — dsh 0.2.2 already owns that
 * decoration (ui-permission-presets); a second one throws and stopped dsh-web from
 * booting. Tier switching lives in the tab: it moves the two real knobs
 * (`setSandboxMode` + `setApprovalPolicy`) through the host route. No named preset
 * is contributed, because `auto` is reserved for the Auto integration and `custom`
 * presets cannot be persisted.
 *
 * React is external (the harness module table provides it); styling uses theme
 * tokens only, and only existing slots are used.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Tier, VibeGuardView, VibeGuardState } from './face.ts'
import { NS, de, en } from './locales.ts'
import { VibeGuardSelect, type VibeGuardSelectInjected } from './VibeGuardSelect.tsx'
import { VibeGuardTab, VibeGuardTitle, type VibeGuardTabInjected } from './VibeGuardTab.tsx'

export const name = 'dsh-vibe-guard-client'

/** Services this client needs from the harness. */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sessions', 'remote', 'remote.permissionPresets']

const TAB_ID = 'dsh-vibe-guard'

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



/**
 * The host is reached through the /api channel, not a service read: a client
 * plugin runs in the browser against the module table and cannot read a host
 * service (same shape as dsh-projects).
 */
const api = (p: string) => '/api/dsh-vibe-guard/' + p

/** C1: a non-2xx response is an error, never a body. The old version returned
 *  error JSON (or threw on an HTML error page) and callers cast it to a view —
 *  a 500 turned into a white-screen tab. */
async function getJson(path: string): Promise<any> {
  const res = await fetch(api(path), { headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`)
  return res.json()
}

async function postJson(path: string, body: unknown): Promise<any> {
  const res = await fetch(api(path), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`POST ${path}: HTTP ${res.status}`)
  return res.json()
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

async function refresh(sessionId: SessionId, t: TranslateNS<typeof NS>): Promise<void> {
  const store = stores.get(sessionId)
  if (store === undefined) return
  const view = await viewOf(sessionId)
  store.set(view === null ? { view: null, error: t('error') } : { view, error: null })
}

function storeFor(sessionId: SessionId, t: TranslateNS<typeof NS>): SnapshotStore<VibeGuardState> {
  touch(sessionId)
  let store = stores.get(sessionId)
  if (store === undefined) {
    store = createSnapshotStore<VibeGuardState>({ view: null, error: null })
    stores.set(sessionId, store)
    void refresh(sessionId, t)
  }
  return store
}

/**
 * Register the sidebar tab type and its two seats.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {

  const t = ctx.locale.bind(NS)

  ctx.effect(() => ctx.locale.register(NS, { en, de }), 'vibe-guard: locales')

  // One invalidation source: every known Session store is republished.
  ctx.effect(() => {
    for (const sessionId of stores.keys()) void refresh(sessionId, t)
    return () => {}
  }, 'vibe-guard: store refresh on mount')

  // C2: host-side changes (agent approvals, a tier moved elsewhere, another
  // client) never reach the store on their own. Refresh whenever the window
  // regains focus — cheap (one GET per VISIBLE session, R4) and kills the
  // stale-tab class of bugs. Sessions whose store the view has not touched
  // recently are skipped: nothing renders them, and rendering refreshes them.
  ctx.effect(() => {
    const onVisible = (): void => {
      if (document.visibilityState !== 'visible') return
      for (const sessionId of stores.keys()) {
        if (!recentlyTouched(sessionId)) continue
        void refresh(sessionId, t)
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { document.removeEventListener('visibilitychange', onVisible) }
  }, 'vibe-guard: refresh on focus')

  ctx.effect(() => () => { stores.clear(); lastTouched.clear() }, 'vibe-guard: store cache')

  // ponytail: /permission decoration removed — dsh 0.2.2 decorates it itself (duplicate throws,
  // which broke ui-permission-presets). Tier switching lives in the sidebar tab.

  // --- 2. right-sidebar tab ---------------------------------------------------
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: 'vibe-guard',
    priority: 'extension',
    title: () => t('tab.title'),
    guide: [{ id: 'open', order: 60, title: () => t('tab.title'), description: () => t('section.ledger') }],
  }), 'vibe-guard: tab type')

  const tabInject = (sessionId: SessionId): VibeGuardTabInjected => ({
    hooks: { vibeGuard: storeFor(sessionId, t) },
    host: { session: sessionId, get: getJson, post: postJson, url: api },
    // C1/C3: a network failure must resolve to `false`, never throw — the tab's
    // failure feedback (`if (!(await revoke(...))) setFailed(...)`) is skipped
    // entirely by a throw.
    revoke: async (fingerprint: string) => {
      try {
        const body = await postJson('revoke', { session: sessionId, fingerprint })
        if (body?.ok === true) await refresh(sessionId, t)
        return body?.ok === true
      } catch {
        return false
      }
    },
    setTier: async (tier: Tier) => {
      try {
        const body = await postJson('tier', { session: sessionId, tier })
        if (body?.ok === true) await refresh(sessionId, t)
        return body?.ok === true
      } catch {
        return false
      }
    },
    // The editable rulesheet: POST replaces all stored user sections; a non-2xx
    // (sanitization reject) resolves to false, never throws.
    saveRulesheet: async (next: { allow: string[]; deny: string[]; environment: string[] }) => {
      try {
        const body = await postJson('rulesheet', next)
        if (body?.ok === true) await refresh(sessionId, t)
        return body?.ok === true
      } catch {
        return false
      }
    },
  })

  // C4: one stable catalog loader for every Select instance — rebuilt per inject
  // call it would change identity every render and re-trigger the fetch effect.
  const loadCatalog = async (): Promise<import('./VibeGuardSelect.tsx').HostOption[]> => {
    const r = await ctx.remote.permissionPresets.catalog()
    if (!r.ok) throw new Error(r.error.message)
    return r.value.options
  }

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTab,
  )), 'vibe-guard: body')

  // Chat-box dropdown: shadows the host picker (priority -1 renders first) with host levels + tiers.
  ctx.effect(() => ctx.slots.inject('conversation.input.permission', () => ctx.slots.register({
    name: 'conversation.input.permission',
    priority: -1,
    locale: NS,
    inject: (sessionId: SessionId): VibeGuardSelectInjected => ({
      ...tabInject(sessionId),
      loadCatalog,
      selectHost: async (preset: string) => {
        const live = ctx.sessions.binding(sessionId)?.session
        if (live === undefined) return false
        const r = await live.command(`/permission ${preset}`)
        return r.ok === true
      },
    }),
  }, VibeGuardSelect)), 'vibe-guard: chat-box dropdown')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTitle,
  )), 'vibe-guard: title')
}

export type { VibeGuardTabInjected } from './VibeGuardTab.tsx'
export type { VibeGuardState, VibeGuardView, VibeGuardFace, Tier } from './face.ts'
