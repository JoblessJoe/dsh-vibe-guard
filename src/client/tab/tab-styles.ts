import type { CSSProperties } from 'react'

export const S: Record<string, CSSProperties> = {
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
