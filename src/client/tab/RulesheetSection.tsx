import { useState } from 'react'
import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import { Section } from './Section.tsx'

type RulesheetSections = { allow: string[]; deny: string[]; environment: string[] }

const SECTIONS: Array<{ key: keyof RulesheetSections; label: string }> = [
  { key: 'allow', label: 'rulesheet.allow' },
  { key: 'deny', label: 'rulesheet.deny' },
  { key: 'environment', label: 'rulesheet.environment' },
]

/**
 * The editable rulesheet: one textarea per section, one rule per line. Saving
 * replaces ALL stored user sections at once (the host sanitizes + caps). The
 * built-in floor is never shown or editable here — it is re-added at review
 * time by the host.
 */
export function RulesheetSection({ saved, saveRulesheet, t }: {
  saved: RulesheetSections
  saveRulesheet: (next: RulesheetSections) => Promise<boolean>
  t: T
}): ReactNode {
  const [draft, setDraft] = useState<RulesheetSections>({
    allow: saved.allow.join('\n'),
    deny: saved.deny.join('\n'),
    environment: saved.environment.join('\n'),
  })
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  const parse = (text: string): string[] => text.split('\n').map(l => l.trim()).filter(l => l !== '')

  const onSave = async (): Promise<void> => {
    if (status === 'saving') return
    setStatus('saving')
    const ok = await saveRulesheet({
      allow: parse(draft.allow),
      deny: parse(draft.deny),
      environment: parse(draft.environment),
    })
    setStatus(ok ? 'saved' : 'failed')
  }

  const isEmpty = saved.allow.length === 0 && saved.deny.length === 0 && saved.environment.length === 0

  return (
    <Section title={t('section.rulesheet')} hint={t('rulesheet.hint')}>
      {isEmpty && <p style={S.muted}>{t('rulesheet.empty')}</p>}
      {SECTIONS.map(({ key, label }) => (
        <div key={key} style={S.rsBlock}>
          <label style={S.rsLabel} htmlFor={`vibe-rulesheet-${key}`}>{t(label)}</label>
          <textarea
            id={`vibe-rulesheet-${key}`}
            style={S.rsArea}
            rows={3}
            placeholder={t('rulesheet.placeholder')}
            value={draft[key]}
            onChange={e => { setDraft(d => ({ ...d, [key]: e.target.value })); setStatus('idle') }}
          />
        </div>
      ))}
      <div style={S.line}>
        <button type="button" style={S.saveBtn} disabled={status === 'saving'} onClick={() => { void onSave() }}>
          {t('rulesheet.save')}
        </button>
        {status === 'saved' && <span style={S.meta}>{t('rulesheet.saved')}</span>}
        {status === 'failed' && <span style={S.errText}>{t('rulesheet.failed')}</span>}
      </div>
    </Section>
  )
}
