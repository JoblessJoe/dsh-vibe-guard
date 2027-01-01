export type EffectClass =
  | 'read-only'
  | 'workspace-write'
  | 'outside-workspace'
  | 'network'
  | 'destructive'
  | 'secrets'
  | 'exec'
  | 'rule-write'

/** Strictness order. The strictest class in a compound command wins. */
export const CLASS_STRICTNESS: EffectClass[] = [
  'read-only',
  'workspace-write',
  'exec',
  'outside-workspace',
  'network',
  'destructive',
  'rule-write',
  'secrets',
]

/** Strictest of two classes. */
export function stricter(a: EffectClass, b: EffectClass): EffectClass {
  return CLASS_STRICTNESS.indexOf(b) > CLASS_STRICTNESS.indexOf(a) ? b : a
}
