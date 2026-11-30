/**
 * Vibe Guard client half.
 *
 * Two seats:
 * 1. a bare-invocation decoration on the HOST `/permission` command. The host
 *    command's slash-menu row, its argument form and its durable lifecycle
 *    logging are untouched — a decoration replaces only the bare menu-pick/enter.
 *    `/permission <preset>` keeps working. Selecting here moves the two real
 *    knobs through the host (`setSandboxMode` + `setApprovalPolicy`); no named
 *    preset is contributed, because `auto` is reserved for the Auto integration
 *    and `custom` presets cannot be persisted.
 * 2. the right-sidebar "Vibe Guard" tab, registered as a tab type plus the two
 *    keyed seats (`sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`).
 *
 * React is external (the harness module table provides it); styling uses theme
 * tokens only, and only existing slots are used.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ClientSessionContext } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { CommandUiContract, SelectOption } from '@deepseek-ai/dsh-client-ui-commands/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Tier, VibeGuardFace, VibeGuardState } from './face.ts'
import { NS, de, en } from './locales.ts'
import { VibeGuardTab, VibeGuardTitle, type VibeGuardTabInjected } from './VibeGuardTab.tsx'

export const name = 'dsh-vibe-guard-client'

/** Services this client needs from the harness. */
export const inject = ['slots', 'locale', 'commandUi', 'sessions', 'sidebarRightTabs', 'vibeGuard']

const TAB_ID = 'dsh-vibe-guard'
const TIERS: readonly Tier[] = ['auto', 'ask', 'deny']

/** One store per Session/Project; the tab and the picker read the same store. */
const stores = new Map<SessionId, SnapshotStore<VibeGuardState>>()

let appCtx: ClientContext | null = null

const faceOf = (): VibeGuardFace | undefined => appCtx?.get('vibeGuard') as VibeGuardFace | undefined

/** Resolve the view for one Session (the host face is assumed to carry `view`). */
function viewOf(sessionId: SessionId): VibeGuardViewLike {
  const face = faceOf()
  if (face === undefined) return null
  return face.view?.(sessionId) ?? face
}

type VibeGuardViewLike = VibeGuardFace | null

function refresh(sessionId: SessionId, t: TranslateNS<typeof NS>): void {
  const store = stores.get(sessionId)
  if (store === undefined) return
  const face = faceOf()
  if (face === undefined) { store.set({ view: null, error: t('error') }); return }
  store.set({ view: face.view?.(sessionId) ?? face, error: null })
}

function storeFor(sessionId: SessionId, t: TranslateNS<typeof NS>): SnapshotStore<VibeGuardState> {
  let store = stores.get(sessionId)
  if (store === undefined) {
    store = createSnapshotStore<VibeGuardState>({ view: null, error: null })
    stores.set(sessionId, store)
    refresh(sessionId, t)
  }
  return store
}

/** `N classes · <class list> · last reason · provenance` for one outcome. */
function tierDetail(view: VibeGuardFace, tier: Tier, t: TranslateNS<typeof NS>): string {
  const classes = Object.entries(view.classes).filter(([, outcome]) => outcome === tier).map(([name]) => name)
  const parts = [`${classes.length} ${t('classes.count')}`]
  if (classes.length > 0) parts.push(classes.slice(0, 4).join(', '))
  const last = view.ledger.filter(e => e.outcome === tier).at(-1)
  if (last !== undefined) parts.push(`${t('decision.reason')}: ${last.reason} · ${t('decision.provenance')}: ${last.provenance}`)
  return parts.join(' · ')
}

function stateDetail(view: VibeGuardFace, t: TranslateNS<typeof NS>): string {
  const live = view.grants.filter(g => g.expiresAt === null || g.expiresAt > Date.now()).length
  return `${view.ledger.length} ${t('section.ledger').toLowerCase()} · ${live} ${t('section.grants').toLowerCase()} · ${view.networkAllowlist.length} ${t('section.allowlist').toLowerCase()}`
}

function optionsOf(view: VibeGuardFace, t: TranslateNS<typeof NS>): SelectOption[] {
  const tierGroup = { name: 'tier', label: t('picker.group.tier') }
  const stateGroup = { name: 'session', label: t('picker.group.session') }
  const options: SelectOption[] = TIERS.map(tier => ({
    id: tier,
    label: t(`tier.${tier}`),
    detail: tierDetail(view, tier, t),
    group: tierGroup,
    ...(view.mode === tier ? { active: true, badge: t('tier.current') } : {}),
  }))
  options.push({
    id: 'state',
    label: t('picker.state'),
    detail: stateDetail(view, t) + (view.apply === undefined ? ` · ${t('picker.readonly')}` : ''),
    group: stateGroup,
  })
  return options
}

/**
 * Register the picker decoration, the sidebar tab type and its two seats.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  appCtx = ctx
  const t = ctx.locale.bind(NS)
  const command = ctx.get('commandUi') as CommandUiContract

  ctx.effect(() => ctx.locale.register(NS, { en, de }), 'vibe-guard: locales')

  // One invalidation source: every known Session store is republished.
  ctx.effect(() => {
    const face = faceOf()
    if (face?.invalidations === undefined) return () => {}
    return face.invalidations.subscribe(() => {
      for (const sessionId of stores.keys()) refresh(sessionId, t)
    })
  }, 'vibe-guard: store invalidations')

  ctx.effect(() => () => { stores.clear() }, 'vibe-guard: store cache')

  // --- 1. bare-invocation decoration on the host /permission command --------
  ctx.effect(() => command.decorate({
    name: 'permission',
    // Capability filter: only sessions with a resolvable Vibe Guard view.
    available: session => viewOf(session.sessionId) !== null,
    ui: {
      kind: 'popupSelect',
      options: async (session) => {
        const view = viewOf(session.sessionId)
        if (view === null) throw new Error(t('error'))
        return optionsOf(view, t)
      },
      // The `state` row is informational; only the three outcomes move a knob.
      onSelect: (option, session) => {
        const tier = option.id as Tier
        if (!TIERS.includes(tier)) return
        const face = faceOf()
        if (face?.apply === undefined) return
        face.apply(tier)
        refresh(session.sessionId, t)
      },
    },
  }), 'vibe-guard: /permission decoration')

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
    revoke: (fingerprint: string) => {
      const face = faceOf()
      const ok = face?.revoke(fingerprint) === true
      if (ok) refresh(sessionId, t)
      return ok
    },
  })

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS, inject },
    VibeGuardTab,
  )), 'vibe-guard: body')

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: TAB_ID, locale: NS, inject },
    VibeGuardTitle,
  )), 'vibe-guard: title')
}

export type { VibeGuardTabInjected } from './VibeGuardTab.tsx'
export type { VibeGuardState, VibeGuardView, VibeGuardFace, Tier } from './face.ts'
