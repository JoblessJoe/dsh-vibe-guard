import { lstatSync, readlinkSync } from 'node:fs'
import { dirname, normalize, resolve as pathResolve } from 'node:path'
import type { EffectClass } from './effect-class.ts'
import { isSecretPath } from './secret-paths.ts'

/** Resolve a relative argument against the workspace root, normalizing `..` segments. */
export function resolveRelative(raw: string, workspaceRoot: string): string {
  if (raw.startsWith('/') || raw.startsWith('~')) return raw
  return pathResolve(workspaceRoot, raw)
}

/** Class one resolved path against the workspace root. */
export function classifyPath(path: string, workspaceRoot: string, home = process.env.HOME ?? ''): EffectClass {
  if (isSecretPath(path, home)) return 'secrets'
  return path === workspaceRoot || path.startsWith(workspaceRoot + '/') ? 'workspace-write' : 'outside-workspace'
}

/**
 * Resolve a path, following symlinks. `realpathSync` throws when the target does not
 * exist yet, which is exactly the case a deny check must catch: a workspace symlink
 * pointing at `~/.ssh/id_ed25519` before the file exists. So the chain is followed
 * manually, one hop at a time, with relative link targets resolved against the link's
 * own directory. Bounded so a symlink loop cannot hang the classifier.
 */
export function resolvePath(p: string, home = process.env.HOME ?? ''): string {
  const expanded = p.startsWith('~') ? (home + p.slice(1)) : p
  let abs = normalize(expanded.startsWith('/') ? expanded : `/${expanded}`) // collapse `..`: /ws/../../x is NOT inside /ws
  for (let hop = 0; hop < 16; hop++) {
    let link: string
    try {
      if (!lstatSync(abs).isSymbolicLink()) break
      link = readlinkSync(abs)
    } catch {
      /* not present yet — the textual path is what the deny check needs */
      break
    }
    const target = link.startsWith('/') ? link : pathResolve(dirname(abs), link)
    abs = normalize(target)
  }
  return abs
}
