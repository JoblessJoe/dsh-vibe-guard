import { classify, resolvePath } from '../classifier/index.ts'
import type { GateExec } from './gate-types.ts'

/**
 * A3: harness tools that do what a gated tool does under another name/shape. They are
 * rewritten to the gated equivalent so the same classifier, tiers and audit row apply:
 * - `terminal_send {text}` types a command into a persistent shell → `bash`.
 * - `str_replace_editor {command, path}` → `read` (view) / `write` (create, str_replace, insert).
 * - `apply_patch {input}` writes/deletes the files named by its `*** Add|Update|Delete File:` lines
 *   → `write` on the worst path (a non-workspace one first, so an outside/secrets target is judged).
 * Every other harness tool is documented in WHAT-IT-DOES (ungated list).
 */
export function aliasTool(exec: GateExec): GateExec {
  const a = (exec.arguments ?? {}) as Record<string, unknown>
  if (exec.name === 'terminal_send') return { ...exec, aliasOf: exec.name, name: 'bash', arguments: { command: String(a.text ?? '') } }
  if (exec.name === 'str_replace_editor') return { ...exec, aliasOf: exec.name, paths: [String(a.path ?? '')], name: a.command === 'view' ? 'read' : 'write', arguments: { file_path: String(a.path ?? '') } }
  if (exec.name === 'apply_patch') {
    const files = [...String(a.input ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$|^\*\*\* Move to:\s*(.+?)\s*$/gm)].map((m) => m[1] ?? m[2])
    const root = exec.agent?.session?.header?.cwd ?? process.cwd()
    const rank = (f: string) => ({ secrets: 3, 'outside-workspace': 2 } as Record<string, number>)[classify('write', { file_path: f }, root, (p) => resolvePath(p)).cls] ?? 0
    const worst = files.sort((x, y) => rank(y) - rank(x))[0]
    return { ...exec, aliasOf: exec.name, paths: files, name: 'write', arguments: { file_path: worst ?? '' } }
  }
  return exec
}
