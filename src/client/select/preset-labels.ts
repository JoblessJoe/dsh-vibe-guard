import type { HostOption } from './select-types.ts'
import { AUTO_REVIEW, PRESET_EN, PRESET_KEYS } from './menu-constants.ts'

/** The menu label of one host preset, localized. */
export function presetLabel(o: HostOption, t: (key: string, params?: Record<string, string>) => string): string {
  if (o.value === AUTO_REVIEW) return t('auto.label')
  const key = PRESET_KEYS[o.value]
  // Same rule as the host: a built-in preset keeps its product label unless the host renamed it.
  if (key !== undefined && (o.name === o.value || o.name === PRESET_EN[o.value])) return t(key)
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.name)
    ? o.name.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : o.name
}
