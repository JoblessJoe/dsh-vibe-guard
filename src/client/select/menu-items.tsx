import type { ReactNode } from 'react'
import {
  PermissionIconAutoReviewRegular, PermissionIconFullAccessRegular,
  PermissionIconReadOnlyRegular, PermissionIconWorkspaceWriteRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostOption } from './select-types.ts'
import { AUTO_REVIEW, FULL_ACCESS, VG_ID } from './menu-constants.ts'
import { presetLabel } from './preset-labels.ts'
import { VibeGuardGlyph } from './VibeGuardGlyph.tsx'

type Translate = (key: string, params?: Record<string, string>) => string

const hostGlyphs = new Map<string, ReactNode>([
  ['read-only', <PermissionIconReadOnlyRegular />],
  ['workspace-write', <PermissionIconWorkspaceWriteRegular />],
  [FULL_ACCESS, <PermissionIconFullAccessRegular />],
  [AUTO_REVIEW, <PermissionIconAutoReviewRegular />],
])

/** The host glyphs plus our own shield (its gradient ids are per instance, see VibeGuardGlyph). */
export function glyphsFor(uid: string): Map<string, ReactNode> {
  const glyphs = new Map(hostGlyphs)
  glyphs.set(VG_ID, <VibeGuardGlyph uid={uid} />)
  return glyphs
}

/** The dropdown rows: the host's presets plus the Vibe Guard row. */
export function buildMenuItems(options: HostOption[], glyphs: Map<string, ReactNode>, vgLabel: string, t: Translate): MenuEntry[] {
  return [
    ...options.filter(o => o.value !== 'custom').map(o => {
      const text = presetLabel(o, t)
      const icon = glyphs.get(o.value)
      return {
        id: o.value,
        label: o.value === AUTO_REVIEW
          ? (
            <span className="vg-optlabel" aria-label={`${text} ${t('auto.badge')}`}>
              <span className="vg-label">{text}</span>
              <span className="vg-badge">{t('auto.badge')}</span>
            </span>
          )
          : text,
        ...icon === undefined ? {} : { icon },
      }
    }),
    { id: VG_ID, label: vgLabel, icon: glyphs.get(VG_ID) },
  ]
}
