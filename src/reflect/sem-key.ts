/**
 * Target key for refusals: the same class + resolved paths is the same action
 * whatever the form (`edit f` vs a python rewrite of f). Null when the call has
 * no resolvable target (opaque, no paths) — only the exact fingerprint applies.
 */
export function semKey(cls: string, paths: readonly string[] | undefined, opaque: boolean | undefined): string | null {
  if (opaque === true || paths === undefined || paths.length === 0) return null
  return `sem:${cls}:${[...paths].sort().join('|')}`
}
