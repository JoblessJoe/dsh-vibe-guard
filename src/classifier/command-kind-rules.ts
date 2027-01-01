import { existsSync } from 'node:fs'
import { resolve as pathResolve } from 'node:path'
import { stricter } from './effect-class.ts'
import type { CallState, ClassifyContext } from './call-state.ts'
import {
  DESTRUCTIVE, GIT_DESTRUCTIVE, GIT_READ, INTERPRETERS, NETWORK, PACKAGE_MANAGERS, PRIVILEGE, READ_ONLY,
  RESOLVES_PACKAGES, SAFE_MODULES, SERVICE, SERVICE_READ_SUB, SYSTEM_WIDE, TOOLCHAIN, WRITE_COMMANDS,
} from './command-vocabulary.ts'
import { decompressWrite, inPlaceWrite } from './file-mutations.ts'
import { hostsIn } from './hosts.ts'

const FIND_EXEC_FLAGS = ['-exec', '-execdir', '-ok', '-okdir']

/**
 * Raise the class for what this one command IS (git, find, a destructive
 * command, an interpreter, a network tool, a writer, a toolchain, or an
 * unknown binary). Operands are judged separately, in operand-paths.ts.
 */
export function applyCommandKind(state: CallState, ctx: ClassifyContext, part: string, partIndex: number, argv: string[], cmd: string): void {
  if (cmd === 'git') applyGit(state, argv)
  else if (cmd === 'find' && argv.some((a) => ['-delete', ...FIND_EXEC_FLAGS].includes(a))) applyFindDelete(state, ctx, argv)
  else if (DESTRUCTIVE.has(cmd)) applyDestructive(state, argv, cmd)
  else if (INTERPRETERS.has(cmd)) applyInterpreter(state, partIndex, argv)
  else if (NETWORK.has(cmd)) applyNetworkTool(state, ctx, part, argv, cmd)
  else if (WRITE_COMMANDS.has(cmd) || inPlaceWrite(part) || decompressWrite(part)) state.cls = stricter(state.cls, 'workspace-write')
  else if (TOOLCHAIN.has(cmd)) state.cls = stricter(state.cls, 'exec')
  else if (!READ_ONLY.has(cmd)) {
    // Unknown command: never auto-allow what cannot be parsed.
    state.opaque = true
    state.cls = stricter(state.cls, 'exec')
  }
}

function applyGit(state: CallState, argv: string[]): void {
  const sub = argv[1] ?? ''
  if (GIT_DESTRUCTIVE.has(sub) || argv.includes('--hard') || argv.includes('-fd')) { state.cls = stricter(state.cls, 'destructive'); state.insideWorkspace = false } // uncommitted work is not recoverable
  else if ((sub === 'fetch' || sub === 'pull') && !argv.slice(2).some((a) => /[:@\/]/.test(a) && !a.startsWith('-'))) state.cls = stricter(state.cls, 'workspace-write') // a configured remote name, no URL
  else if (sub === 'push' || sub === 'fetch' || sub === 'pull' || sub === 'clone') state.cls = stricter(state.cls, 'network')
  else if (sub === 'config' && (argv.includes('--global') || argv.includes('--system'))) state.cls = stricter(state.cls, 'outside-workspace')
  else if (!GIT_READ.has(sub)) state.cls = stricter(state.cls, 'workspace-write')
}

function applyFindDelete(state: CallState, ctx: ClassifyContext, argv: string[]): void {
  state.cls = stricter(state.cls, 'destructive') // paths decide inside/outside later
  // A2: the `-exec` payload is a command of its own — classify it too (network, secrets, opaque…)
  // instead of treating every find -exec as one destructive-in-workspace call.
  for (let i = 0; i < argv.length; i++) {
    if (!FIND_EXEC_FLAGS.includes(argv[i])) continue
    let end = argv.findIndex((a, j) => j > i && (a === ';' || a === '\\;' || a === '+'))
    if (end === -1) end = argv.length
    const sub = ctx.classifyNested(argv.slice(i + 1, end).map((a) => (a === '{}' ? './_found_' : a)).join(' '))
    state.cls = stricter(state.cls, sub.cls)
    state.hosts.push(...sub.hosts)
    if (sub.opaque) state.opaque = true
    // `destructive` inside the workspace is auto; a network/secrets/exec payload must not hide behind that.
    if (!['read-only', 'workspace-write', 'destructive'].includes(sub.cls) || !sub.insideWorkspace) state.insideWorkspace = false
  }
}

function applyDestructive(state: CallState, argv: string[], cmd: string): void {
  state.cls = stricter(state.cls, 'destructive')
  if (PRIVILEGE.has(cmd) || SYSTEM_WIDE.has(cmd)) state.insideWorkspace = false // sudo/su/shutdown act on the system, not on a path (R10: `shutdown now` has a junk operand)
  if (SERVICE.has(cmd) && !(argv.length > 1 && SERVICE_READ_SUB.has(argv.find((a, i) => i > 0 && !a.startsWith('-')) ?? ''))) state.insideWorkspace = false
}

function applyInterpreter(state: CallState, partIndex: number, argv: string[]): void {
  // A `-c` / `-e` payload is code this parser cannot see into. The command name is
  // known, but the effect is not, so the call counts as unparseable and stays ask:
  // `bash -c "rm -rf /"` must not auto-pass just because `bash` is a known name.
  if (argv.includes('-c') || argv.includes('-e')) state.opaque = true
  const mod = argv[argv.indexOf('-m') + 1]
  if (argv.includes('-m') && !SAFE_MODULES.has(mod ?? '')) state.opaque = true // `python -m http.server` serves the cwd
  // `... | sh` / `... | python`: the interpreter reads its program from stdin, which is unseen code.
  if (partIndex > 0 && argv.slice(1).filter((a) => !a.startsWith('-')).length === 0) state.opaque = true
  state.cls = stricter(state.cls, 'exec')
}

function applyNetworkTool(state: CallState, ctx: ClassifyContext, part: string, argv: string[], cmd: string): void {
  if (['npx', 'bunx', 'uvx', 'pipx'].includes(cmd)) {
    const pkg = argv.slice(1).find((a) => !a.startsWith('-')) ?? ''
    // a binary already installed in the project is a local run; anything else is fetched from the network and executed
    state.cls = stricter(state.cls, existsSync(pathResolve(ctx.workspaceRoot, 'node_modules/.bin', pkg)) ? 'exec' : 'network')
  } else if (PACKAGE_MANAGERS.has(cmd)) {
    const sub = argv[1] ?? ''
    // `npm` with no subcommand, or a resolving subcommand, is network; a local
    // runner (`npm test`, `npm run lint`) is not.
    if (sub === '' || RESOLVES_PACKAGES.has(sub)) state.cls = stricter(state.cls, 'network')
    else state.cls = stricter(state.cls, 'exec')
  } else if (/\b(localhost|127\.0\.0\.1|\[::1\])\b/.test(part) && hostsIn(part).length === 0) {
    state.cls = stricter(state.cls, 'exec') // loopback only: a local service, not the network
  } else {
    state.cls = stricter(state.cls, 'network')
  }
}
