/**
 * Shared numeric constants. One definition each, so the per-call bookkeeping
 * maps, the grant TTLs and the user-message window cannot drift apart (code
 * review 2026-12-26, JUST-NAMING-IT 5/6/10).
 *
 * @module dsh-vibe-guard/consts
 */

/**
 * Cap for the per-call bookkeeping maps (gate's commandByCall, autoDecisions,
 * requestsByCall and chatNotes): a long session drops the OLDEST entries
 * instead of growing forever. The check is `size >= CAP` BEFORE the insert, so
 * the steady state is exactly CAP entries (the old `size > CAP` let each map
 * sit at CAP+1 — LOW-11).
 */
export const CALL_MAP_CAP = 500

/**
 * Grant lifetime for a user-confirmed "always allow". ONE definition: the
 * trust ledger grants (ledger.ts) and the capability grants (capabilities.ts)
 * share it — they were two copies of the same 24h.
 */
export const GRANT_TTL_MS = 24 * 60 * 60 * 1000

/** How many recent user messages are kept per session (the reviewer's authority window). */
export const USER_MSG_KEEP = 50

/**
 * Insert into a per-session map while keeping it bounded: at the cap the OLDEST
 * key (insertion order) is dropped first, like the gate's per-call maps. A key
 * that is already present is updated in place and never evicts anything.
 */
export function setCapped<K, V>(map: Map<K, V>, key: K, value: V, cap = CALL_MAP_CAP): void {
  if (!map.has(key) && map.size >= cap) {
    const oldest = map.keys().next()
    if (!oldest.done) map.delete(oldest.value)
  }
  map.set(key, value)
}
