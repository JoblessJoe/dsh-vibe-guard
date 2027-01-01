import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'
import type { VibeGuardView } from '../face.ts'
import { fmtTime } from './formatting.ts'

/** The session's allowed network domains. */
export function NetworkAllowlistSection({ allowlist, t }: { allowlist: VibeGuardView['networkAllowlist']; t: T }): ReactNode {
  return (
    <Section title={t('section.allowlist')}>
      {allowlist.length === 0
        ? <p style={S.muted}>{t('empty.allowlist')}</p>
        : <ul style={S.list}>
          {allowlist.map(a => (
            <li key={a.domain} style={S.line}>
              <code style={S.code}>{a.domain}</code>
              <span style={S.meta}>{fmtTime(a.grantedAt)} · {a.source === 'user' ? t('grant.source.user') : t('grant.source.approval')}</span>
            </li>
          ))}
        </ul>}
    </Section>
  )
}
