import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'
import type { VibeGuardView } from '../face.ts'
import { fmtTime } from './formatting.ts'

/** The user's allow/deny rules, confirmed or proposed, each revocable. */
export function RulesSection({ rules, busy, failed, onRevoke, t }: {
  rules: VibeGuardView['rules']
  busy: string | null
  failed: ReadonlySet<string>
  onRevoke: (ruleId: string) => void
  t: T
}): ReactNode {
  return (
    <Section title={t('section.rules')} hint={t('rules.hint')}>
      {rules.length === 0
        ? <p style={S.muted}>{t('empty.rules')}</p>
        : <ul style={S.list}>
          {rules.map(r => (
            <li key={r.id} style={S.line}>
              <span style={S.outcome}>{r.confirmed ? t('rule.confirmed') : t('rule.proposed')}</span>
              <span style={S.command}>
                <code style={S.code}>{r.effect}</code> {r.text}
                {r.target !== null ? <span style={S.meta}> · {r.target}</span> : null}
              </span>
              <span style={S.meta}>
                {r.scope} · {t('decision.provenance')}: {r.provenance}
                {r.expiresAt !== null ? ` · ${t('grant.expires')} ${fmtTime(r.expiresAt)}` : ` · ${t('grant.never')}`}
              </span>
              <button type="button" style={S.dangerBtn} aria-label={`${t('revoke')} ${r.text}`} disabled={busy !== null} onClick={() => { onRevoke(r.id) }}>
                {t('revoke')}
              </button>
              {failed.has(r.id) ? <span style={S.errText}>{t('revoke.failed')}</span> : null}
            </li>
          ))}
        </ul>}
    </Section>
  )
}
