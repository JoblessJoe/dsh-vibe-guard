import { resolve as pathResolve } from 'node:path'
import { resolvePath } from '../classifier/index.ts'

/** Resolve a rule target to an absolute path for the deny match. */
export function ruleTargetPath(args: Record<string, unknown>, root: string): string | null {
  const raw = typeof args.target === 'string' ? args.target.trim() : ''
  if (raw === '') return null
  if (raw.startsWith('/') || raw.startsWith('~')) return resolvePath(raw)
  return resolvePath(pathResolve(root, raw))
}
