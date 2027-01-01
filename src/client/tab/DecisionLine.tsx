import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { LedgerEntry } from '../face.ts'

/** One decision line: outcome, tool, command, reason and provenance. */
export function DecisionLine({ e, t }: { e: LedgerEntry; t: T }): ReactNode {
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
