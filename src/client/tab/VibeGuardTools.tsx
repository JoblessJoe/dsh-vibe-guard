import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'
import type { VibeGuardHost } from '../face.ts'
import { ReviewerCard } from './ReviewerCard.tsx'
import { Explain } from './Explain.tsx'
import { Suggestions } from './Suggestions.tsx'
import { PersistedLog } from './PersistedLog.tsx'

export function VibeGuardTools({ host, t }: { host: VibeGuardHost; t: T }): ReactNode {
  return <><ReviewerCard host={host} t={t} /><Explain host={host} t={t} /><Suggestions host={host} t={t} /><PersistedLog host={host} t={t} /></>
}
