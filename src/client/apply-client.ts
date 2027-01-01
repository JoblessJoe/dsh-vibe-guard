import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { NS, de, en } from './locales.ts'
import { VibeGuardSelect, type HostOption, type VibeGuardSelectInjected } from './select/index.ts'
import { VibeGuardTab, VibeGuardTitle } from './tab/index.ts'
import { clearStores, refreshAllStores, refreshRecentlyTouchedStores } from './session-stores.ts'
import { tabInjectFor } from './tab-injection.ts'
import { registerUpdateNotice } from 'dsh-update-kit'

const TAB_ID = 'dsh-vibe-guard'

/**
 * Register the sidebar tab type, its two seats and the chat-box dropdown.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => registerUpdateNotice(ctx, 'dsh-vibe-guard'), 'dsh-vibe-guard: update notice')
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { en, de }), 'vibe-guard: locales')
  installStoreRefresh(ctx, t)
  // ponytail: /permission decoration removed — dsh 0.2.2 decorates it itself (duplicate throws,
  // which broke ui-permission-presets). Tier switching lives in the sidebar tab.
  registerSidebarTab(ctx, t)
  registerChatBoxDropdown(ctx, t)
  registerSidebarTabTitle(ctx, t)
}

/** When the stores republish: on mount, and on window focus. */
function installStoreRefresh(ctx: ClientContext, t: TranslateNS<typeof NS>): void {
  // One invalidation source: every known Session store is republished.
  ctx.effect(() => {
    refreshAllStores(t)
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
      refreshRecentlyTouchedStores(t)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => { document.removeEventListener('visibilitychange', onVisible) }
  }, 'vibe-guard: refresh on focus')

  ctx.effect(() => () => { clearStores() }, 'vibe-guard: store cache')
}

/** The right-sidebar tab: its type and its body. */
function registerSidebarTab(ctx: ClientContext, t: TranslateNS<typeof NS>): void {
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: 'vibe-guard',
    priority: 'extension',
    title: () => t('tab.title'),
    guide: [{ id: 'open', order: 60, title: () => t('tab.title'), description: () => t('section.ledger') }],
  }), 'vibe-guard: tab type')

  const inject = (sessionId: SessionId) => tabInjectFor(sessionId, t)
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS, inject },
    VibeGuardTab,
  )), 'vibe-guard: body')
}

/** The right-sidebar tab chip title. */
function registerSidebarTabTitle(ctx: ClientContext, t: TranslateNS<typeof NS>): void {
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS, inject: (sessionId: SessionId) => tabInjectFor(sessionId, t) },
    VibeGuardTitle,
  )), 'vibe-guard: title')
}

/** Chat-box dropdown: shadows the host picker (priority -1 renders first) with host levels + tiers. */
function registerChatBoxDropdown(ctx: ClientContext, t: TranslateNS<typeof NS>): void {
  // C4: one stable catalog loader for every Select instance — rebuilt per inject
  // call it would change identity every render and re-trigger the fetch effect.
  const loadCatalog = async (): Promise<HostOption[]> => {
    const r = await ctx.remote.permissionPresets.catalog()
    if (!r.ok) throw new Error(r.error.message)
    return r.value.options
  }
  ctx.effect(() => ctx.slots.inject('conversation.input.permission', () => ctx.slots.register({
    name: 'conversation.input.permission',
    priority: -1,
    locale: NS,
    inject: (sessionId: SessionId): VibeGuardSelectInjected => ({
      ...tabInjectFor(sessionId, t),
      loadCatalog,
      selectHost: async (preset: string) => {
        const live = ctx.sessions.binding(sessionId)?.session
        if (live === undefined) return false
        const r = await live.command(`/permission ${preset}`)
        return r.ok === true
      },
    }),
  }, VibeGuardSelect)), 'vibe-guard: chat-box dropdown')
}
