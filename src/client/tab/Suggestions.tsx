import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { VibeGuardHost } from '../face.ts'
import { Section } from './Section.tsx'

/** C4: fingerprints the user keeps approving, one click from a reviewer allow rule. */
export function Suggestions({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  const [list, setList] = useState<any[]>([])
  const load = (): void => { host.get('suggestions').then(b => setList(b.suggestions ?? [])).catch(() => setList([])) }
  useEffect(load, [host.session])
  const accept = (fingerprint: string): void => { host.post('suggestions/accept', { fingerprint }).then(load).catch(() => {}) }
  return (
    <Section title={t('suggest.title')} hint={t('suggest.hint')}>
      {list.length === 0 ? <p style={S.muted}>{t('suggest.empty')}</p> : (
        <ul style={S.list}>
          {list.map(s => (
            <li key={s.fingerprint} style={S.line}>
              <span style={S.command}><code style={S.code}>{s.command}</code> <span style={S.meta}>{t('suggest.times', { n: String(s.n) })}</span></span>
              <button type="button" style={S.saveBtn} onClick={() => accept(s.fingerprint)}>{t('suggest.accept')}</button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
