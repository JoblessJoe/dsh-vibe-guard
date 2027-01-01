import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'
import type { VibeGuardView } from '../face.ts'
import { DecisionLine } from './DecisionLine.tsx'
import { LIST_LIMIT } from './formatting.ts'

/** The append-only trust ledger, with the grant and allowlist counts. */
export function LedgerSection({ view, liveGrantCount, t }: { view: VibeGuardView; liveGrantCount: number; t: T }): ReactNode {
  return (
    <Section title={t('section.ledger')} hint={t('ledger.appendOnly')}>
      <p style={S.meta}>
        {view.ledger.length} {t('section.ledger').toLowerCase()} · {liveGrantCount} {t('section.grants').toLowerCase()} · {view.networkAllowlist.length} {t('section.allowlist').toLowerCase()}
      </p>
      {view.ledger.length === 0
        ? <p style={S.muted}>{t('empty.ledger')}</p>
        : <ul style={S.list}>
          {view.ledger.slice(0, LIST_LIMIT).map(e => <DecisionLine key={e.id} e={e} t={t} />)}
        </ul>}
      {view.ledger.length > LIST_LIMIT && (
        <p style={S.muted}>{t('showing', { shown: String(LIST_LIMIT), total: String(view.ledger.length) })}</p>
      )}
    </Section>
  )
}
