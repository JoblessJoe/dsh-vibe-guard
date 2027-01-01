import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { VibeGuardHost } from '../face.ts'
import { Section } from './Section.tsx'
import { fmtTime } from './formatting.ts'

const OUTCOMES = ['auto', 'ask', 'deny'] as const

/** C1/C5: persisted decision log (telemetry-backed) with filters, expandable rows, JSONL export. */
export function PersistedLog({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  const [outcome, setOutcome] = useState('')
  const [cls, setCls] = useState('')
  const [rows, setRows] = useState<any[] | null>(null)
  const [state, setState] = useState<'idle' | 'failed' | 'off'>('idle')
  const [open, setOpen] = useState<string | null>(null)
  const qs = (extra = ''): string => `decisions?persisted=1&session=${encodeURIComponent(host.session)}${outcome ? `&outcome=${outcome}` : ''}${cls ? `&cls=${encodeURIComponent(cls)}` : ''}${extra}`
  const load = (): void => {
    host.get(qs('&limit=100&review=1')).then(b => { setRows(b.decisions ?? []); setState(b.telemetry === false ? 'off' : 'idle') }).catch(() => setState('failed'))
  }
  useEffect(load, [host.session, outcome, cls])
  return (
    <Section title={t('persist.title')} hint={t('persist.hint')}>
      <div style={S.line}>
        <select aria-label={t('persist.outcome')} value={outcome} onChange={e => setOutcome(e.target.value)}>
          <option value="">{t('persist.outcome')}: {t('persist.all')}</option>
          {OUTCOMES.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
        <input aria-label={t('persist.cls')} placeholder={t('persist.cls')} value={cls} onChange={e => setCls(e.target.value)} style={S.rsArea} size={10} />
        <button type="button" style={S.saveBtn} onClick={load}>{t('persist.reload')}</button>
        <a style={S.meta} href={host.url(qs('&format=jsonl&limit=5000'))} download>{t('persist.export')}</a>
      </div>
      {state === 'failed' && <span style={S.errText}>{t('persist.failed')}</span>}
      {state === 'off' && <p style={S.muted}>{t('persist.off')}</p>}
      {rows !== null && rows.length === 0 && state === 'idle' && <p style={S.muted}>{t('persist.empty')}</p>}
      <ul style={S.list}>
        {(rows ?? []).map(r => (
          <li key={r.id} style={S.line}>
            <button type="button" style={S.saveBtn} aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span style={S.outcome}>{r.outcome}</span> <code style={S.code}>{r.cls}</code> {fmtTime(r.at)}
            </button>
            <span style={S.command}><code style={S.code}>{open === r.id ? r.command : String(r.command ?? '').slice(0, 80)}</code></span>
            {open === r.id && (
              <span style={S.meta}>
                {t('decision.reason')}: {r.reason} · {t('decision.provenance')}: {r.provenance}
                {r.review ? <pre style={S.code}>{t('persist.review')}:{'\n'}{String(r.review.prompt ?? r.review.error ?? '')}{'\n→ '}{String(r.review.answer ?? '')}</pre> : null}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** C2: reviewer backstop card + user-sourced reset. */
