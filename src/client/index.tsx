/**
 * Vibe Guard client half.
 *
 * One seat: the right-sidebar "Vibe Guard" tab, registered as a tab type plus the
 * two keyed seats (`sidebar.right.pane.tab` and `sidebar.right.pane.tab.title`).
 * The HOST `/permission` command is NOT decorated — dsh 0.2.2 already owns that
 * decoration (ui-permission-presets); a second one throws and stopped dsh-web from
 * booting. Tier switching lives in the tab: it moves the two real knobs
 * (`setSandboxMode` + `setApprovalPolicy`) through the host route. No named preset
 * is contributed, because `auto` is reserved for the Auto integration and `custom`
 * presets cannot be persisted.
 *
 * React is external (the harness module table provides it); styling uses theme
 * tokens only, and only existing slots are used.
 */

export const name = 'dsh-vibe-guard-client'

/** Services this client needs from the harness. */
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sessions', 'remote', 'remote:pluginManager', 'remote.permissionPresets']

export { apply } from './apply-client.ts'
export type { VibeGuardTabInjected } from './tab/index.ts'
export type { VibeGuardState, VibeGuardView, VibeGuardFace, Tier } from './face.ts'
