/**
 * Chat-box access dropdown: the host's levels plus Vibe Guard's three tiers in ONE menu.
 * Registered on `conversation.input.permission` at priority -1, which shadows the host's
 * picker (lowest renders) instead of decorating a second command. Host rows still switch
 * through `/permission <preset>`; tier rows go through POST /tier (the two real knobs).
 */
import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconChevronDownOutlineRegular, Menu, PermissionIconAutoReviewRegular, PermissionIconFullAccessRegular,
  PermissionIconReadOnlyRegular, PermissionIconWorkspaceWriteRegular, RiskConfirmation,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Tier, VibeGuardState } from './face.ts'
import { NS } from './locales.ts'

export interface HostOption { value: string; name: string; description?: string }

export interface VibeGuardSelectInjected {
  hooks: { vibeGuard: { subscribe: (l: () => void) => () => void; getSnapshot: () => VibeGuardState } }
  /** The host's own catalog (PermissionCatalog Remote). */
  loadCatalog: () => Promise<HostOption[]>
  /** Switch a host preset through the host's own `/permission` command. */
  selectHost: (preset: string) => Promise<boolean>
  setTier: (tier: Tier) => Promise<boolean>
}

export type VibeGuardSelectProps =
  PropsRuntime<'conversation.input.permission'>
  & InjectFace<VibeGuardSelectInjected>
  & PropsLocale<NS>

const PRESET_KEYS: Record<string, string> = {
  'read-only': 'preset.readOnly', 'workspace-write': 'preset.workspaceWrite', 'danger-full-access': 'preset.fullAccess',
}
const PRESET_EN: Record<string, string> = {
  'read-only': 'Read Only', 'workspace-write': 'Workspace Write', 'danger-full-access': 'Full access',
}
const FULL_ACCESS = 'danger-full-access'
const AUTO_REVIEW = 'auto'
const TIER_PREFIX = 'vg:'
const VG_ID = TIER_PREFIX + 'auto'

/** Our shield with </>, 16px like the host glyphs, in the Vibe Guard purples (not currentColor).
 *  C7: gradient ids are per-instance — two rendered instances would otherwise
 *  collide on the same document and the first definition would win. */
const VibeGuardGlyph = ({ uid }: { uid: string }): ReactNode => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
  <defs>
    <linearGradient id={`vg-s-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a78bfa"/><stop offset="1" stopColor="#6d28d9"/></linearGradient>
    <linearGradient id={`vg-f-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a78bfa" stopOpacity=".28"/><stop offset="1" stopColor="#6d28d9" stopOpacity=".1"/></linearGradient>
  </defs>
  <path d="M12 2 4 5v6c0 5 3.4 8.6 8 11 4.6-2.4 8-6 8-11V5l-8-3z" fill={`url(#vg-f-${uid})`} stroke={`url(#vg-s-${uid})`} strokeWidth="1.6" strokeLinejoin="round"/>
  <path d="M8.6 8.8 5.9 11.5l2.7 2.7M15.4 8.8l2.7 2.7-2.7 2.7M13.1 8.2l-2.2 6.6" fill="none" stroke="#7c3aed" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

const hostGlyphs = new Map<string, ReactNode>([
  ['read-only', <PermissionIconReadOnlyRegular />],
  ['workspace-write', <PermissionIconWorkspaceWriteRegular />],
  [FULL_ACCESS, <PermissionIconFullAccessRegular />],
  [AUTO_REVIEW, <PermissionIconAutoReviewRegular />],
])

// The host's own trigger styling (PermissionSelect.module.css), as one scoped sheet.
const CSS = `
.vg-trigger{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:220px;height:28px;padding:0 4px 0 8px;border:none;border-radius:var(--dsw-radius-sm);outline:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-weight:500;cursor:pointer}
@media (hover:hover){.vg-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
.vg-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.vg-trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.vg-icon{display:inline-flex;flex:0 0 auto}
.vg-icon svg{width:14px;height:14px}
.vg-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vg-optlabel{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%}
.vg-badge{flex:none;color:var(--dsw-alias-label-tertiary);font-size:8px;line-height:10px;font-weight:500;letter-spacing:.2px}
.vg-chevron{display:inline-flex;flex:0 0 auto;color:var(--dsw-alias-label-caption);transition:transform 120ms ease}
.vg-chevron-open{transform:rotate(180deg)}
@container (max-width:460px){.vg-trigger:has(.vg-icon) .vg-label{display:none}}
`

export function VibeGuardSelect({ locked, loadCatalog, selectHost, setTier, useProjection, useVibeGuard, t }: VibeGuardSelectProps): ReactNode {
  const selection = useProjection('permissions')
  const view = useVibeGuard((s: VibeGuardState) => s.view)
  const [options, setOptions] = useState<HostOption[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [ack, setAck] = useState(false)
  // C3: a failed tier/preset switch used to be swallowed with zero feedback
  // ('tier.failed' existed for exactly this). Shown under the trigger until the
  // next successful pick. 'load.failed' covers a catalog that never loaded.
  const [failed, setFailed] = useState<'load' | 'change' | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const glyphs = new Map(hostGlyphs)
  glyphs.set(VG_ID, <VibeGuardGlyph uid={uid} />)

  // C4-adjacent: the loader is stable now (memoized in index.tsx), but guard
  // against a re-run anyway and never leave the dropdown empty without a trace.
  useEffect(() => {
    let live = true
    void loadCatalog()
      .then((o) => { if (live) setOptions(o) })
      .catch(() => { if (live) { setOptions([]); setFailed('load') } })
    return () => { live = false }
  }, [loadCatalog])

  if (selection === undefined || options === null) return null

  const hostValue = selection.currentValue
  // Vibe Guard is on exactly when its tier is auto. The knobs it sets equal a host preset,
  // so the host's value can't tell us — the tier is the source of truth.
  const vgOn = view?.mode === 'auto'
  const labelOf = (o: HostOption): string => {
    if (o.value === AUTO_REVIEW) return t('auto.label')
    const key = PRESET_KEYS[o.value]
    // Same rule as the host: a built-in preset keeps its product label unless the host renamed it.
    if (key !== undefined && (o.name === o.value || o.name === PRESET_EN[o.value])) return t(key)
    return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.name)
      ? o.name.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : o.name
  }
  const vgLabel = t('tab.title')
  const currentValue = vgOn ? VG_ID : hostValue
  const current = options.find(o => o.value === hostValue)
  const label = vgOn ? vgLabel : current === undefined ? hostValue : labelOf(current)

  const items: MenuEntry[] = [
    ...options.filter(o => o.value !== 'custom').map(o => {
      const text = labelOf(o)
      const icon = glyphs.get(o.value)
      return {
        id: o.value,
        label: o.value === AUTO_REVIEW
          ? (
            <span className="vg-optlabel" aria-label={`${text} ${t('auto.badge')}`}>
              <span className="vg-label">{text}</span>
              <span className="vg-badge">{t('auto.badge')}</span>
            </span>
          )
          : text,
        ...icon === undefined ? {} : { icon },
      }
    }),
    { id: VG_ID, label: vgLabel, icon: glyphs.get(VG_ID) },
  ]
  const selectedId = currentValue

  const run = (p: Promise<boolean>): void => {
    setBusy(true)
    setFailed(null)
    void p.then((ok) => { if (!ok) setFailed('change') }).catch(() => setFailed('change')).then(() => setBusy(false))
  }
  const apply = (id: string): void => {
    // A host pick turns Vibe Guard off (tier back to the strict `ask`); our row turns it on.
    // C3: the old chain ignored setTier's result — a failed tier write left the host
    // preset switched while the guard tier stayed auto, silently. Now any failed
    // step surfaces 'tier.failed' instead.
    run(id.startsWith(TIER_PREFIX)
      ? setTier('auto')
      : selectHost(id).then((hostOk) => (hostOk ? setTier('ask') : false)))
  }
  const choose = (id: string): void => {
    setOpen(false)
    if (id === selectedId || (id === VG_ID && vgOn)) return
    if (id === FULL_ACCESS || id === AUTO_REVIEW) { setAck(false); setConfirm(id); return }
    apply(id)
  }

  const auto = confirm === AUTO_REVIEW

  return (
    <>
      <style>{CSS}</style>
      {failed !== null && (
        <span role="status" style={{ fontSize: 11, color: '#e5484d' }}>{t(failed === 'load' ? 'load.failed' : 'tier.failed')}</span>
      )}
      <Menu
        open={open}
        items={items}
        selectedId={selectedId}
        onSelect={choose}
        onClose={() => { setOpen(false) }}
        side="top"
        portal
        anchor={
          <button
            type="button"
            className="vg-trigger"
            aria-label={t('mode', { name: label })}
            disabled={locked || busy}
            onClick={() => { setOpen(!open) }}
          >
            {glyphs.get(currentValue) !== undefined && <span className="vg-icon" aria-hidden>{glyphs.get(currentValue)}</span>}
            <span className="vg-label">{label}</span>
            <span className={open ? 'vg-chevron vg-chevron-open' : 'vg-chevron'} aria-hidden><IconChevronDownOutlineRegular /></span>
          </button>
        }
      />
      {confirm !== null && (
        <RiskConfirmation
          open
          title={auto ? t('auto.confirm.title') : t('confirm.title')}
          description={auto ? t('auto.confirm.description') : t('confirm.description')}
          acknowledgeLabel={auto ? t('auto.confirm.acknowledge') : t('confirm.acknowledge')}
          cancelLabel={t('confirm.cancel')}
          closeLabel={t('close')}
          confirmLabel={auto ? t('auto.confirm.enable') : t('confirm.enable')}
          acknowledged={ack}
          disabled={locked}
          onAcknowledgedChange={setAck}
          onCancel={() => { setConfirm(null) }}
          onConfirm={() => { const id = confirm; setConfirm(null); apply(id) }}
        />
      )}
    </>
  )
}
