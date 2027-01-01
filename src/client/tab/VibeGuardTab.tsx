/** Vibe Guard right-sidebar tab body: ledger, grants, deny-list, allowlist, decisions. */

import type { ReactNode } from 'react'
import type { VibeGuardView } from '../face.ts'
import type { VibeGuardTabProps } from './tab-types.ts'
import { S } from './tab-styles.ts'
import { TIER_ORDER } from './formatting.ts'
import { useRevoke } from './use-revoke.ts'
import { LedgerSection } from './LedgerSection.tsx'
import { GrantsSection } from './GrantsSection.tsx'
import { RulesSection } from './RulesSection.tsx'
import { RulesheetSection } from './RulesheetSection.tsx'
import { DenyListSection } from './DenyListSection.tsx'
import { NetworkAllowlistSection } from './NetworkAllowlistSection.tsx'
import { VibeGuardTools } from './VibeGuardTools.tsx'
import { DecisionsSection } from './DecisionsSection.tsx'

/** How many rules of each class tier the view carries, e.g. `{ auto: 3, ask: 4 }`. */
function countClassTiers(view: VibeGuardView): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const tier of TIER_ORDER) counts[tier] = 0
  for (const tier of Object.values(view.classes)) counts[tier] = (counts[tier] ?? 0) + 1
  return counts
}

/**
 * Render one Session's Vibe Guard page.
 * @param props - the session store, the host actions and localized copy.
 * @returns the class counts and the sections. (Tier switching lives in the
 * chat-box dropdown, not here — the tab is read/revoke only.)
 */
export function VibeGuardTab({ useVibeGuard, revoke, saveRulesheet, host, t }: VibeGuardTabProps): ReactNode {
  const state = useVibeGuard(s => s)
  const view: VibeGuardView | null = state.view
  const { failed, busy, doRevoke } = useRevoke(revoke)

  if (state.error !== null) return <p style={S.muted}>{state.error}</p>
  if (view === null) return <p style={S.muted}>{t('loading')}</p>

  const counts = countClassTiers(view)
  const live = view.grants.filter(g => g.expiresAt === null || g.expiresAt > Date.now())
  const onRevoke = (fingerprint: string): void => { void doRevoke(fingerprint) }

  return (
    <div style={S.page}>
      <div style={S.head}>
        <span style={S.meta}>
          {TIER_ORDER.map(k => `${counts[k] ?? 0} ${k}`).join(' · ')}
        </span>
      </div>
      <LedgerSection view={view} liveGrantCount={live.length} t={t} />
      <GrantsSection live={live} busy={busy} failed={failed} onRevoke={onRevoke} t={t} />
      <RulesSection rules={view.rules} busy={busy} failed={failed} onRevoke={onRevoke} t={t} />
      <RulesheetSection
        saved={view.rulesheet ?? { allow: [], deny: [], environment: [] }}
        saveRulesheet={saveRulesheet}
        t={t}
      />
      <DenyListSection denyList={view.denyList} t={t} />
      <NetworkAllowlistSection allowlist={view.networkAllowlist} t={t} />
      <VibeGuardTools host={host} t={t} />
      <DecisionsSection decisions={view.decisions} t={t} />
    </div>
  )
}
