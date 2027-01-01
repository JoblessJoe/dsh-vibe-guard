import type { ReactNode } from 'react'
import { RiskConfirmation } from '@deepseek-ai/dsh-client-ui-primitives'
import { AUTO_REVIEW } from './menu-constants.ts'

type Translate = (key: string, params?: Record<string, string>) => string

/** The risk acknowledgement before switching to full access or auto review. */
export function HostRiskDialog({ confirm, acknowledged, locked, onAcknowledgedChange, onCancel, onConfirm, t }: {
  confirm: string
  acknowledged: boolean
  locked: boolean
  onAcknowledgedChange: (v: boolean) => void
  onCancel: () => void
  onConfirm: () => void
  t: Translate
}): ReactNode {
  const auto = confirm === AUTO_REVIEW
  return (
    <RiskConfirmation
      open
      title={auto ? t('auto.confirm.title') : t('confirm.title')}
      description={auto ? t('auto.confirm.description') : t('confirm.description')}
      acknowledgeLabel={auto ? t('auto.confirm.acknowledge') : t('confirm.acknowledge')}
      cancelLabel={t('confirm.cancel')}
      closeLabel={t('close')}
      confirmLabel={auto ? t('auto.confirm.enable') : t('confirm.enable')}
      acknowledged={acknowledged}
      disabled={locked}
      onAcknowledgedChange={onAcknowledgedChange}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
