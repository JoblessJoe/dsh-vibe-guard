

/** Classes that bounce once for reflection instead of asking at once. */
export const SOFT = new Set(['network', 'outside-workspace', 'destructive', 'exec', 'secrets'])

/** Read-only plugin-manager actions: safe to wave through with the guard on. */
export const PM_READONLY = new Set(['list_plugins', 'list_bundles', 'list_version_exemptions'])
/** Classes the deterministic layer already judged safe: their sandbox escalation
 *  is a formality, no reviewer round trip needed. */
export const BENIGN = new Set(['read-only', 'workspace-write'])
/** Classes the reviewer may never decide: rule writes exist precisely so no
 *  automated judge can wave them through. Secrets ARE reviewable (BUG-54). */
export const NEVER_REVIEWABLE = new Set(['rule-write'])
