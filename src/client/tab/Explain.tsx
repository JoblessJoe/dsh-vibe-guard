import { useState } from 'react'
import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { VibeGuardHost } from '../face.ts'
import { Section } from './Section.tsx'

/** C3: dry-run — real classifier + policy, nothing executed. */
export function Explain({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  const [cmd, setCmd] = useState('')
  const [res, setRes] = useState<any>(null)
  const [failed, setFailed] = useState(false)
  const run = (): void => {
    setFailed(false)
    host.post('explain', { command: cmd, session: host.session }).then(b => { if (b.ok) setRes(b); else { setRes(null); setFailed(true) } }).catch(() => setFailed(true))
  }
  return (
    <Section title={t('explain.title')} hint={t('explain.hint')}>
      <textarea style={S.rsArea} rows={2} placeholder={t('explain.placeholder')} value={cmd} onChange={e => setCmd(e.target.value)} />
      <div style={S.line}>
        <button type="button" style={S.saveBtn} disabled={cmd.trim() === ''} onClick={run}>{t('explain.run')}</button>
        {failed && <span style={S.errText}>{t('explain.failed')}</span>}
      </div>
      {res && (
        <p style={S.meta}>
          {t('explain.class')}: <code style={S.code}>{res.cls}</code> · {t('explain.outcome')}: <span style={S.outcome}>{res.mode}</span> · {t('decision.provenance')}: {res.provenance}
          <br />{res.reason}
        </p>
      )}
    </Section>
  )
}

/** C4: fingerprints the user keeps approving, one click from a reviewer allow rule. */
