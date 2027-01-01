import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { VibeGuardHost, VibeGuardState } from '../face.ts'
import { NS } from '../locales.ts'

/** Injected face for the tab body: the session store plus the host actions. */
export interface VibeGuardTabInjected {
  hooks: {
    /** Per-session view store, refreshed by the plugin's store. */
    vibeGuard: { subscribe: (l: () => void) => () => void; getSnapshot: () => VibeGuardState }
  }
  /** Revoke one grant through the host (the ledger itself is append-only). */
  revoke: (fingerprint: string) => Promise<boolean>
  /** Replace the user's editable rulesheet sections through the host. */
  saveRulesheet: (next: { allow: string[]; deny: string[]; environment: string[] }) => Promise<boolean>
  /** Route access for the C1-C5 tools. */
  host: VibeGuardHost
}

export type VibeGuardTabProps =
  PropsRuntime<'sidebar.right.pane.tab'>
  & InjectFace<VibeGuardTabInjected>
  & PropsLocale<NS>


export type T = VibeGuardTabProps['t']
