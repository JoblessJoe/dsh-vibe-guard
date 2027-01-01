import type { Grant } from '../face.ts'
import type { T } from './tab-types.ts'

export const TIER_ORDER = ['auto', 'ask'] as const

/** How many ledger/decision rows the tab shows before a "showing N of M" line. */
export const LIST_LIMIT = 40


export function fmtTime(at: number): string {
  return new Date(at).toLocaleString()
}

export function expiryOf(g: Grant, t: T): string {
  if (g.expiresAt === null) return t('grant.never')
  return `${t('grant.expires')} ${fmtTime(g.expiresAt)}`
}
