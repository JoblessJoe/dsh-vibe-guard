/** Vibe Guard right-sidebar tab body: ledger, grants, deny-list, allowlist, decisions. */

import { useEffect, useState } from 'react'
import type { ReactNode, CSSProperties } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Grant, LedgerEntry, Tier, VibeGuardState, VibeGuardView } from './face.ts'
import { NS } from './locales.ts'
import type { VibeGuardHost } from './face.ts'

/** Injected face for the tab body: the session store plus the host actions. */
export interface VibeGuardTabInjected {
  hooks: {
    /** Per-session view store, refreshed by the plugin's store. */
    vibeGuard: { subscribe: (l: () => void) => () => void; getSnapshot: () => VibeGuardState }
  }
  /** Revoke one grant through the host (the ledger itself is append-only). */
  revoke: (fingerprint: string) => Promise<boolean>
  /** Replace the user's editable rulesheet sections through the host. */
  saveRulesheet: (next: { allow: string[]; deny: string[]; environment: string[] }) => Promise<boolean>
  /** Route access for the C1-C5 tools. */
  host: VibeGuardHost
}

export type VibeGuardTabProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<VibeGuardTabInjected>
  & PropsLocale<NS>

const TIER_ORDER = ['auto', 'ask'] as const

/** How many ledger/decision rows the tab shows before a "showing N of M" line. */
const LIST_LIMIT = 40

function fmtTime(at: number): string {
  return new Date(at).toLocaleString()
}

function expiryOf(g: Grant, t: VibeGuardTabProps['t']): string {
  if (g.expiresAt === null) return t('grant.never')
  return `${t('grant.expires')} ${fmtTime(g.expiresAt)}`
}

/** One decision line: outcome, tool, command, reason and provenance. */
function DecisionLine({ e, t }: { e: LedgerEntry; t: VibeGuardTabProps['t'] }): ReactNode {
  return (
    <li style={S.line}>
      <span style={S.outcome}>{e.outcome}</span>
      <span style={S.command}>
        <code style={S.code}>{e.tool}</code> {e.command}
      </span>
      <span style={S.meta}>
        {t('decision.reason')}: {e.reason} · {t('decision.provenance')}: {e.provenance}
      </span>
    </li>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }): ReactNode {
  return (
    <section style={S.section}>
      <h2 style={S.h2}>
        {title}
        {hint ? <span style={S.hint}> · {hint}</span> : null}
      </h2>
      {children}
    </section>
  )
}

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
function RulesheetSection({ saved, saveRulesheet, t }: {
  saved: RulesheetSections
  saveRulesheet: (next: RulesheetSections) => Promise<boolean>
  t: VibeGuardTabProps['t']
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


type T = VibeGuardTabProps['t']
const OUTCOMES = ['auto', 'ask', 'deny'] as const

/** C1/C5: persisted decision log (telemetry-backed) with filters, expandable rows, JSONL export. */
function PersistedLog({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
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
function ReviewerCard({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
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
function Explain({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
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
function Suggestions({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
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

function VibeGuardTools({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  return <><ReviewerCard host={host} t={t} /><Explain host={host} t={t} /><Suggestions host={host} t={t} /><PersistedLog host={host} t={t} /></>
}

/**
 * Render one Session's Vibe Guard page.
 * @param props - the session store, the host actions and localized copy.
 * @returns the class counts and the sections. (Tier switching lives in the
 * chat-box dropdown, not here — the tab is read/revoke only.)
 */
export function VibeGuardTab({ useVibeGuard, revoke, saveRulesheet, host, t }: VibeGuardTabProps): ReactNode {
  const state = useVibeGuard(s => s)
  const view: VibeGuardView | null = state.view
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  // C5: one revoke in flight at a time — a double click used to fire two POSTs.
  const [busy, setBusy] = useState<string | null>(null)

  if (state.error !== null) return <p style={S.muted}>{state.error}</p>
  if (view === null) return <p style={S.muted}>{t('loading')}</p>

  const counts: Record<string, number> = {}
  for (const tier of TIER_ORDER) counts[tier] = 0
  for (const tier of Object.values(view.classes)) counts[tier] = (counts[tier] ?? 0) + 1

  const decisions = view.decisions
  const live = view.grants.filter(g => g.expiresAt === null || g.expiresAt > Date.now())

  const doRevoke = async (fingerprint: string): Promise<void> => {
    if (busy !== null) return
    setBusy(fingerprint)
    try {
      const ok = await revoke(fingerprint)
      // C5: clear the failure on success — the old `failed` set was never
      // cleared, so a retry that worked still showed "revoke failed".
      setFailed(prev => {
        if (!prev.has(fingerprint)) return prev
        const next = new Set(prev)
        next.delete(fingerprint)
        return next
      })
      if (!ok) setFailed(prev => new Set(prev).add(fingerprint))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div style={S.page}>
      <div style={S.head}>
        <span style={S.meta}>
          {TIER_ORDER.map(k => `${counts[k] ?? 0} ${k}`).join(' · ')}
        </span>
      </div>

      <Section title={t('section.ledger')} hint={t('ledger.appendOnly')}>
        <p style={S.meta}>
          {view.ledger.length} {t('section.ledger').toLowerCase()} · {live.length} {t('section.grants').toLowerCase()} · {view.networkAllowlist.length} {t('section.allowlist').toLowerCase()}
        </p>
        {view.ledger.length === 0
          ? <p style={S.muted}>{t('empty.ledger')}</p>
          : <ul style={S.list}>
            {view.ledger.slice(0, LIST_LIMIT).map(e => <DecisionLine key={e.id} e={e} t={t} />)}
          </ul>}
        {view.ledger.length > LIST_LIMIT && (
          <p style={S.muted}>{t('showing', { shown: String(LIST_LIMIT), total: String(view.ledger.length) })}</p>
        )}
      </Section>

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
                <button type="button" style={S.dangerBtn} aria-label={`${t('revoke')} ${g.fingerprint}`} disabled={busy !== null} onClick={() => { void doRevoke(g.fingerprint) }}>
                  {t('revoke')}
                </button>
                {failed.has(g.fingerprint) ? <span style={S.errText}>{t('revoke.failed')}</span> : null}
              </li>
            ))}
          </ul>}
      </Section>

      <Section title={t('section.rules')} hint={t('rules.hint')}>
        {view.rules.length === 0
          ? <p style={S.muted}>{t('empty.rules')}</p>
          : <ul style={S.list}>
            {view.rules.map(r => (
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
                <button type="button" style={S.dangerBtn} aria-label={`${t('revoke')} ${r.text}`} disabled={busy !== null} onClick={() => { void doRevoke(r.id) }}>
                  {t('revoke')}
                </button>
                {failed.has(r.id) ? <span style={S.errText}>{t('revoke.failed')}</span> : null}
              </li>
            ))}
          </ul>}
      </Section>

      <RulesheetSection
        saved={view.rulesheet ?? { allow: [], deny: [], environment: [] }}
        saveRulesheet={saveRulesheet}
        t={t}
      />

      <Section title={t('section.denyList')}>
        {view.denyList.length === 0
          ? <p style={S.muted}>{t('empty.denyList')}</p>
          : <ul style={S.list}>
            {view.denyList.map(d => <li key={d} style={S.line}><code style={S.code}>{d}</code></li>)}
          </ul>}
      </Section>

      <Section title={t('section.allowlist')}>
        {view.networkAllowlist.length === 0
          ? <p style={S.muted}>{t('empty.allowlist')}</p>
          : <ul style={S.list}>
            {view.networkAllowlist.map(a => (
              <li key={a.domain} style={S.line}>
                <code style={S.code}>{a.domain}</code>
                <span style={S.meta}>{fmtTime(a.grantedAt)} · {a.source === 'user' ? t('grant.source.user') : t('grant.source.approval')}</span>
              </li>
            ))}
          </ul>}
      </Section>

      <VibeGuardTools host={host} t={t} />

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
    </div>
  )
}

/** Tab chip title. */
export function VibeGuardTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<NS>): ReactNode {
  return <span style={S.title}>{t('tab.title')}</span>
}

const S: Record<string, CSSProperties> = {
  page: { display: 'flex', flexDirection: 'column', gap: 12, padding: 12 },
  head: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  tierRow: { display: 'flex', gap: 6 },
  tierBtn: {
    fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 8, cursor: 'pointer',
    border: '1px solid var(--color-border, #444)', background: 'var(--color-surface, #1e1e1e)',
    color: 'var(--color-text, inherit)',
  },
  tierActive: {
    fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 8, cursor: 'pointer',
    border: '1px solid var(--color-accent, #7c3aed)', background: 'var(--color-accent-soft, rgba(124,58,237,0.15))',
    color: 'var(--color-accent, #7c3aed)',
  },
  title: { fontSize: 13, fontWeight: 600 },
  h2: { fontSize: 13, fontWeight: 600, margin: 0 },
  section: {
    border: '1px solid var(--color-border, #333)', borderRadius: 10, padding: 12,
    display: 'flex', flexDirection: 'column', gap: 8,
    background: 'var(--color-surface, #1e1e1e)',
  },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 },
  line: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flexWrap: 'wrap' },
  outcome: {
    fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
    padding: '2px 6px', borderRadius: 6, border: '1px solid var(--color-border, #444)',
  },
  command: { flex: 1, minWidth: 160 },
  code: { fontFamily: 'var(--font-mono, monospace)', fontSize: 12 },
  meta: { fontSize: 12, color: 'var(--color-text-secondary, #999)' },
  muted: { margin: 0, fontSize: 12, color: 'var(--color-text-secondary, #999)' },
  hint: { fontWeight: 400, color: 'var(--color-text-secondary, #999)' },
  dangerBtn: {
    background: 'transparent', color: '#e5484d', border: '1px solid rgba(229,72,77,0.4)',
    borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12,
  },
  errText: { color: '#e5484d', fontSize: 12 },
  rsBlock: { display: 'flex', flexDirection: 'column', gap: 4 },
  rsLabel: { fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary, #999)' },
  rsArea: {
    width: '100%', boxSizing: 'border-box', resize: 'vertical', fontSize: 12,
    fontFamily: 'var(--font-mono, monospace)', padding: 6, borderRadius: 6,
    border: '1px solid var(--color-border, #444)', background: 'transparent',
    color: 'var(--color-text, inherit)',
  },
  saveBtn: {
    background: 'transparent', color: 'var(--color-text, inherit)', border: '1px solid var(--color-border, #444)',
    borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12,
  },
}
