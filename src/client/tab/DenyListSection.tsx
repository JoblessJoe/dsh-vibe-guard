import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'

/** The paths the guard treats as secrets or the user denied. */
export function DenyListSection({ denyList, t }: { denyList: string[]; t: T }): ReactNode {
  return (
    <Section title={t('section.denyList')}>
      {denyList.length === 0
        ? <p style={S.muted}>{t('empty.denyList')}</p>
        : <ul style={S.list}>
          {denyList.map(d => <li key={d} style={S.line}><code style={S.code}>{d}</code></li>)}
        </ul>}
    </Section>
  )
}
