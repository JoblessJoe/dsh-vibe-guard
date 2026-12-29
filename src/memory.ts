/**
 * The agent's memory roots — the directories where its persistent memory
 * lives. Writing there must NEVER be blocked (BUG-35): memory is the only
 * state that survives sessions and compaction, and a blocked memory write
 * silently loses knowledge the user asked the agent to keep.
 *
 * Every memory setup is different (claude-memory MCP, deep-projects, a custom
 * AGENTS.md convention, a hand-rolled notes dir), so roots come from the known
 * conventions plus an explicit config list — never from a hardcoded,
 * user-specific absolute path. Convention-discovered roots are existing
 * directories only (a missing directory matches nothing, and the sandbox layer
 * rejects one outright); explicit config roots pass through as named — the
 * user named them, and the agent may need to create the directory.
 *
 * @module dsh-vibe-guard/memory
 */

import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Expand a leading `~` against the home directory. */
function expand(p: string, home: string): string {
  return p === '~' || p.startsWith('~/') ? join(home, p.slice(p.startsWith('~/') ? 2 : 1)) : p
}

/**
 * Discover the agent's memory roots: the configured ones plus the known
 * conventions. Cheap (one readdir + a few stats) and safe to call at startup.
 *
 * @param explicit - config `memoryRoots` entries; `~` expands, others resolve absolute; passed through as named.
 * @param home - home directory (injected for tests).
 * @param env - environment (injected for tests); `DSH_PROJECTS_ROOT` is the deep-projects convention.
 * @returns sorted, deduplicated absolute paths.
 */
export function discoverMemoryRoots(
  explicit: readonly string[] = [],
  home = homedir(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  const roots = new Set<string>()
  for (const raw of explicit) {
    const p = raw.trim()
    if (p === '') continue
    roots.add(resolve(expand(p, home)))
  }
  // Claude Code / claude-memory convention: ~/.claude/projects/<project>/memory/
  const projects = join(home, '.claude', 'projects')
  try {
    for (const entry of readdirSync(projects)) {
      const memory = join(projects, entry, 'memory')
      if (isDir(memory)) roots.add(resolve(memory))
    }
  } catch {
    /* this person has no such convention — fine */
  }
  // AGENTS.md memory convention: ~/.agents/memory/ ONLY — ~/.agents itself also
  // holds AGENTS.md and skills/, which are instructions, not memory (A4).
  const agents = join(home, '.agents', 'memory')
  if (isDir(agents)) roots.add(resolve(agents))
  // deep-projects convention: each project's memory file <root>/<slug>/AGENTS.local.md
  // (not the whole root: that would also cover the projects' AGENTS.md and knowledge/).
  const fromEnv = env.DSH_PROJECTS_ROOT?.trim()
  if (fromEnv !== undefined && fromEnv !== '') {
    const p = resolve(expand(fromEnv, home))
    try {
      for (const slug of readdirSync(p)) {
        if (isDir(join(p, slug))) roots.add(join(p, slug, 'AGENTS.local.md'))
      }
    } catch { /* root missing — nothing to add */ }
  }
  return [...roots].sort()
}

/** True when `p` is a memory root or lives under one. Siblings sharing a prefix (`memory2/`) do not match. */
export function isMemoryPath(p: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    if (p === root || p.startsWith(root.endsWith('/') ? root : root + '/')) return true
  }
  return false
}