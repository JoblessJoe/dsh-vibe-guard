import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { VibeGuardHost } from '../face.ts'
import { Section } from './Section.tsx'
import { fmtTime } from './formatting.ts'

/** C2: reviewer backstop card + user-sourced reset. */
export function ReviewerCard({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  const [r, setR] = useState<any>(undefined)
  const load = (): void => { host.get(`reviewer?session=${encodeURIComponent(host.session)}`).then(b => setR(b.reviewer)).catch(() => setR(null)) }
  useEffect(load, [host.session])
  const reset = (): void => { host.post('reviewer/reset', { session: host.session }).then(b => setR(b.reviewer ?? r)).catch(() => {}) }
  return (
    <Section title={t('reviewer.title')}>
      {!r ? <p style={S.muted}>{t('reviewer.none')}</p> : (
        <div style={S.line}>
          <span style={S.meta}>{r.failures}/{r.maxFailures} {t('reviewer.streak')} · {r.used}/{r.cap} {t('reviewer.cap')} · {r.tripped ? t('reviewer.tripped', { s: String(Math.ceil(r.halfOpenInMs / 1000)) }) : t('reviewer.ok')}</span>
          <button type="button" style={S.dangerBtn} onClick={reset}>{t('reviewer.reset')}</button>
        </div>
      )}
    </Section>
  )
}

/** C3: dry-run — real classifier + policy, nothing executed. */
