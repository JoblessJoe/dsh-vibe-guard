import type { ReactNode } from 'react'
import { S } from './tab-styles.ts'
import type { T } from './tab-types.ts'

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }): ReactNode {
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
