import type { VibeGuard } from '../guard/index.ts'
import { NEGATION } from './user-mentions.ts'

/**
 * User-named project (2026-12-28): "pls change the code in project X" —
 * reads and writes inside a project the user's OWN messages name are never
 * blocked. The user's typed message is the authority (same principle as the
 * plugin_manager fast-path, negation-checked); a user deny rule still wins
 * (it returns as a hard deny before any of this runs). Scoped to project
 * reads and writes only — destructive, network, secrets and rule-write keep
 * their gating, and everything else still reaches the reviewer.
 */
export const USER_PROJECT_CLASSES = new Set(['read-only', 'workspace-write', 'outside-workspace'])

/**
 * Directory names too generic to count as "a project the user named": a
 * mention of "build", "docs" or "src" inside a task message must not
 * authorize every path that happens to have an ancestor with that name.
 */
const GENERIC_DIR_NAMES = new Set([
  'src', 'lib', 'libs', 'bin', 'build', 'dist', 'out', 'obj', 'target', 'tmp', 'temp', 'tmpdir',
  'logs', 'log', 'cache', 'caches', 'node_modules', 'vendor', 'test', 'tests', 'spec', 'specs',
  '__tests__', 'fixtures', 'docs', 'doc', 'documents', 'include', 'inc', 'pub', 'public',
  'private', 'static', 'assets', 'media', 'data', 'db', 'database', 'backup', 'backups',
  'var', 'usr', 'etc', 'home', 'root', 'users', 'user', 'mnt', 'opt', 'srv', 'dev', 'proc',
  'sys', 'run', 'main', 'master', 'staging', 'prod', 'production', 'projects', 'project',
  'code', 'codebase', 'repo', 'repos', 'work', 'workspace', 'workspaces', 'files',
  'downloads', 'desktop', 'share', 'shared', 'debug', 'release',
])

/**
 * Does any path's ancestor (bounded walk) match something the user named in
 * their own recent messages — by full path or by directory name (word
 * boundary, negation-checked, not a generic name)? Home-directory names are
 * covered by the generic list; a match on the literal "/home/u" only fires if
 * the user typed that exact path, which is what they asked for.
 */
/** System trees a casual word ("nginx", "ssh") must never unlock: no project lives there. */
const SYSTEM_TREES = /^\/(etc|usr|var|boot|root|bin|sbin|lib|lib32|lib64|sys|proc|dev|run|srv|opt|snap|System|Library|Applications|private)(\/|$)/

export function userNamedProject(guard: VibeGuard, scope: string, paths: string[]): boolean {
  if (paths.length === 0) return false
  // A path is only "a project the user named" when it is not system territory and no
  // component is a dot-directory (~/.ssh, ~/.config, …): one word in a message must not
  // authorize writes there.
  paths = paths.filter((p) => !SYSTEM_TREES.test(p) && !p.split('/').some((seg) => seg.startsWith('.') && seg.length > 1 && seg !== '..'))
  if (paths.length === 0) return false
  const asked = guard.userText?.recent(scope, 5) ?? []
  if (asked.length === 0) return false
  const word = (needle: string) => new RegExp(`(^|[^\\w-])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`, 'gi')
  for (const p of paths) {
    let dir = p
    for (let hop = 0; hop < 8; hop++) {
      const base = dir.slice(dir.lastIndexOf('/') + 1)
      if (base.length >= 3 && !GENERIC_DIR_NAMES.has(base.toLowerCase())) {
        // Negation-checked: a match only counts when it is not inside the user's
        // own negation window ("don't touch project-x"). userNamed does that via
        // a single boundary pattern; for the per-segment needle we inline it.
        const hit = asked.some((m) => {
          for (const match of m.matchAll(word(dir))) {
            const idx = (match.index ?? 0) + match[1].length
            const before = m.slice(Math.max(0, idx - 80), idx)
            const after = m.slice(idx + dir.length, idx + dir.length + 40)
            if (!NEGATION.test(before) && !NEGATION.test(after)) return true
          }
          for (const match of m.matchAll(word(base))) {
            const idx = (match.index ?? 0) + match[1].length
            const before = m.slice(Math.max(0, idx - 80), idx)
            const after = m.slice(idx + base.length, idx + base.length + 40)
            if (!NEGATION.test(before) && !NEGATION.test(after)) return true
          }
          return false
        })
        if (hit) return true
      }
      const parent = dir.slice(0, dir.lastIndexOf('/')) || '/'
      if (parent === dir) break
      dir = parent
    }
  }
  return false
}
