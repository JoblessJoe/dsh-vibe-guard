/**
 * Chat-box access dropdown: the host's levels plus Vibe Guard's three tiers in ONE menu.
 * Registered on `conversation.input.permission` at priority -1, which shadows the host's
 * picker (lowest renders) instead of decorating a second command. Host rows still switch
 * through `/permission <preset>`; tier rows go through POST /tier (the two real knobs).
 */
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import type { VibeGuardState } from '../face.ts'
import type { HostOption, VibeGuardSelectProps } from './select-types.ts'
import { CSS } from './select-styles.ts'
import { AUTO_REVIEW, FULL_ACCESS, TIER_PREFIX, VG_ID } from './menu-constants.ts'
import { presetLabel } from './preset-labels.ts'
import { buildMenuItems, glyphsFor } from './menu-items.tsx'
import { useHostCatalog } from './use-host-catalog.ts'
import { HostRiskDialog } from './HostRiskDialog.tsx'

export function VibeGuardSelect({ locked, loadCatalog, selectHost, setTier, useProjection, useVibeGuard, t }: VibeGuardSelectProps): ReactNode {
  const selection = useProjection('permissions')
  const view = useVibeGuard((s: VibeGuardState) => s.view)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [ack, setAck] = useState(false)
  // C3: a failed tier/preset switch used to be swallowed with zero feedback
  // ('tier.failed' existed for exactly this). Shown under the trigger until the
  // next successful pick. 'load.failed' covers a catalog that never loaded.
  const [failed, setFailed] = useState<'load' | 'change' | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const glyphs = glyphsFor(uid)
  const options = useHostCatalog(loadCatalog, () => setFailed('load'))

  if (selection === undefined || options === null) return null

  const hostValue = selection.currentValue
  // Vibe Guard is on exactly when its tier is auto. The knobs it sets equal a host preset,
  // so the host's value can't tell us — the tier is the source of truth.
  const vgOn = view?.mode === 'auto'
  const vgLabel = t('tab.title')
  const currentValue = vgOn ? VG_ID : hostValue
  const current = options.find((o: HostOption) => o.value === hostValue)
  const label = vgOn ? vgLabel : current === undefined ? hostValue : presetLabel(current, t)
  const items = buildMenuItems(options, glyphs, vgLabel, t)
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
        <HostRiskDialog
          confirm={confirm}
          acknowledged={ack}
          locked={locked}
          onAcknowledgedChange={setAck}
          onCancel={() => { setConfirm(null) }}
          onConfirm={() => { const id = confirm; setConfirm(null); apply(id) }}
          t={t}
        />
      )}
    </>
  )
}
