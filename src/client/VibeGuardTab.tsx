/** Vibe Guard right-sidebar tab body: ledger, grants, deny-list, allowlist, decisions. */

import { useState } from 'react'
import type { ReactNode, CSSProperties } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { Grant, LedgerEntry, Tier, VibeGuardState, VibeGuardView } from './face.ts'
import { NS } from './locales.ts'

/** Injected face for the tab body: the session store plus the two host actions. */
export interface VibeGuardTabInjected {
  hooks: {
    /** Per-session view store, refreshed by the plugin's store. */
    vibeGuard: { subscribe: (l: () => void) => () => void; getSnapshot: () => VibeGuardState }
  }
  /** Revoke one grant through the host (the ledger itself is append-only). */
  revoke: (fingerprint: string) => Promise<boolean>
}

export type VibeGuardTabProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<VibeGuardTabInjected>
  & PropsLocale<NS>

const TIER_ORDER = ['auto', 'ask', 'deny'] as const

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

/**
 * Render one Session's Vibe Guard page.
 * @param props - the session store, the host actions and localized copy.
 * @returns the class counts and the sections. (Tier switching lives in the
 * chat-box dropdown, not here — the tab is read/revoke only.)
 */
export function VibeGuardTab({ useVibeGuard, revoke, t }: VibeGuardTabProps): ReactNode {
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
}
