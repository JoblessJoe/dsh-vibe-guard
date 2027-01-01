import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { NS } from '../locales.ts'
import { S } from './tab-styles.ts'

/** Tab chip title. */
export function VibeGuardTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<NS>): ReactNode {
  return <span style={S.title}>{t('tab.title')}</span>
}
