/**
 * Chat-box access dropdown: the host's levels plus Vibe Guard's three tiers in ONE menu.
 * Registered on `conversation.input.permission` at priority -1, which shadows the host's
 * picker (lowest renders) instead of decorating a second command. Host rows still switch
 * through `/permission <preset>`; tier rows go through POST /tier (the two real knobs).
 */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { IconChevronDownOutlineRegular, Menu, RiskConfirmation } from '@deepseek-ai/dsh-client-ui-primitives'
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

const FULL_ACCESS = 'danger-full-access'
const AUTO_REVIEW = 'auto'
const TIERS: Tier[] = ['auto', 'ask', 'deny']
const TIER_PREFIX = 'vg:'

export function VibeGuardSelect({ locked, loadCatalog, selectHost, setTier, useProjection, useVibeGuard, t }: VibeGuardSelectProps): ReactNode {
  const selection = useProjection('permissions')
  const view = useVibeGuard((s: VibeGuardState) => s.view)
  const [options, setOptions] = useState<HostOption[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [ack, setAck] = useState(false)

  useEffect(() => { void loadCatalog().then(setOptions).catch(() => setOptions([])) }, [loadCatalog])

  if (selection === undefined || options === null) return null

  const hostValue = selection.currentValue
  const isHostPreset = options.some(o => o.value === hostValue && o.value !== 'custom')
  // Vibe Guard drives the two knobs, so the host reports `custom` — show our tier then.
  const activeTier = !isHostPreset && view !== null ? view.mode : null
  const hostLabel = (o: HostOption): string => o.name
  const current = options.find(o => o.value === hostValue)
  const label = activeTier !== null
    ? `${t('tab.title')} · ${t(`tier.${activeTier}`)}`
    : current === undefined ? hostValue : hostLabel(current)

  const items: MenuEntry[] = [
    ...options.filter(o => o.value !== 'custom').map(o => ({ id: o.value, label: hostLabel(o) })),
    ...TIERS.map(tier => ({ id: TIER_PREFIX + tier, label: `${t('tab.title')} · ${t(`tier.${tier}`)}` })),
  ]
  const selectedId = activeTier !== null ? TIER_PREFIX + activeTier : hostValue

  const run = (p: Promise<boolean>): void => {
    setBusy(true)
    void p.catch(() => false).then(() => setBusy(false))
  }
  const apply = (id: string): void => {
    run(id.startsWith(TIER_PREFIX) ? setTier(id.slice(TIER_PREFIX.length) as Tier) : selectHost(id))
  }
  const choose = (id: string): void => {
    setOpen(false)
    if (id === selectedId) return
    if (id === FULL_ACCESS || id === AUTO_REVIEW) { setAck(false); setConfirm(id); return }
    apply(id)
  }

  return (
    <>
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
            aria-label={label}
            disabled={locked || busy}
            onClick={() => { setOpen(!open) }}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 4px 0 8px',
              border: 'none', borderRadius: 'var(--dsw-radius-sm)', background: 'transparent',
              color: 'var(--dsw-alias-label-secondary)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
            }}
          >
            <span>{label}</span>
            <IconChevronDownOutlineRegular />
          </button>
        }
      />
      {confirm !== null && (
        <RiskConfirmation
          open
          title={t('confirm.title')}
          description={t('confirm.description')}
          acknowledgeLabel={t('confirm.acknowledge')}
          cancelLabel={t('confirm.cancel')}
          closeLabel={t('confirm.cancel')}
          confirmLabel={t('confirm.enable')}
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
