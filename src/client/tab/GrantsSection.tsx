import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'
import type { Grant } from '../face.ts'
import { expiryOf } from './formatting.ts'

/** The live standing grants, each revocable. */
export function GrantsSection({ live, busy, failed, onRevoke, t }: {
  live: Grant[]
  busy: string | null
  failed: ReadonlySet<string>
  onRevoke: (fingerprint: string) => void
  t: T
}): ReactNode {
  return (
    <Section title={t('section.grants')}>
      {live.length === 0
        ? <p style={S.muted}>{t('empty.grants')}</p>
        : <ul style={S.list}>
          {live.map(g => (
            <li key={g.fingerprint} style={S.line}>
              <span style={S.command}>
                <code style={S.code}>{g.fingerprint}</code> {g.scope}
              </span>
              <span style={S.meta}>
                {expiryOf(g, t)} · {g.source === 'user' ? t('grant.source.user') : t('grant.source.approval')}
              </span>
              <button type="button" style={S.dangerBtn} aria-label={`${t('revoke')} ${g.fingerprint}`} disabled={busy !== null} onClick={() => { onRevoke(g.fingerprint) }}>
                {t('revoke')}
              </button>
              {failed.has(g.fingerprint) ? <span style={S.errText}>{t('revoke.failed')}</span> : null}
            </li>
          ))}
        </ul>}
    </Section>
  )
}
