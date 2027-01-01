import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'
import type { VibeGuardView } from '../face.ts'
import { DecisionLine } from './DecisionLine.tsx'
import { LIST_LIMIT } from './formatting.ts'

/** The recent decisions of this session. */
export function DecisionsSection({ decisions, t }: { decisions: VibeGuardView['decisions']; t: T }): ReactNode {
  return (
    <Section title={t('section.decisions')}>
      {decisions.length === 0
        ? <p style={S.muted}>{t('empty.decisions')}</p>
        : <ul style={S.list}>
          {decisions.slice(0, LIST_LIMIT).map(e => <DecisionLine key={e.id} e={e} t={t} />)}
        </ul>}
      {decisions.length > LIST_LIMIT && (
        <p style={S.muted}>{t('showing', { shown: String(LIST_LIMIT), total: String(decisions.length) })}</p>
      )}
    </Section>
  )
}
