import type { PropsLocale, PropsRuntime, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Tier, VibeGuardState } from '../face.ts'
import { NS } from '../locales.ts'

export interface HostOption { value: string; name: string; description?: string }

export interface VibeGuardSelectInjected {
  hooks: { vibeGuard: { subscribe: (l: () => void) => () => void; getSnapshot: () => VibeGuardState } }
  /** The host's own catalog (PermissionCatalog Remote). */
  loadCatalog: () => Promise<HostOption[]>
  /** Switch a host preset through the host's own `/permission` command. */
  selectHost: (preset: string) => Promise<boolean>
  setTier: (tier: Tier) => Promise<boolean>
}

export type VibeGuardSelectProps =
  PropsRuntime<'conversation.input.permission'>
  & InjectFace<VibeGuardSelectInjected>
  & PropsLocale<NS>
