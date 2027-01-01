import { stricter, type EffectClass } from './effect-class.ts'
import type { ClassifiedCall } from './classified-call.ts'
import { RULE_TOOL, RULESHEET_TOOL } from './rule-tools.ts'
import type { CallState, ClassifyContext } from './call-state.ts'
import { DANGER_TEXT, DESTRUCTIVE, DOCKER_DESTRUCTIVE, SERVICE } from './command-vocabulary.ts'
import { splitCommand } from './command-splitting.ts'
import { commandWords, words } from './shell-words.ts'
import { redirectTargets } from './redirects.ts'
import { classifyPath, resolveRelative } from './paths.ts'
import { hostsIn } from './hosts.ts'
import { dumpsEnvironment, hidesExecution } from './hidden-execution.ts'
import { namesGuardApi } from './guard-api.ts'
import { applyCommandKind } from './command-kind-rules.ts'
import { classifyOperands } from './operand-paths.ts'

/**
 * Classify one tool call.
 *
 * @param tool - tool name (`bash`, `write`, `edit`, ...).
 * @param args - parsed tool arguments.
 * @param workspaceRoot - absolute session workspace root.
 * @param resolvePath - absolute-path resolver that rejects symlinked roots.
 */
export function classify(
  tool: string,
  args: unknown,
  workspaceRoot: string,
  resolvePath: (p: string, home?: string) => string,
): ClassifiedCall {
  const a = (args ?? {}) as Record<string, unknown>
  const command = typeof a.command === 'string' ? a.command : ''
  const directPath = typeof a.file_path === 'string' ? a.file_path : ''
  const home = process.env.HOME ?? ''

  if (!command && directPath) return classifyFileTool(tool, directPath, workspaceRoot, resolvePath, home)

  const { parts, opaque: unparseable, ops } = splitCommand(command)
  const state: CallState = {
    cls: 'read-only', insideWorkspace: true, opaque: unparseable, cwd: workspaceRoot, paths: [], hosts: [],
  }
  // The rule tools are their own class and can never be auto-allowed.
  if (tool === RULE_TOOL || tool === RULESHEET_TOOL) state.cls = 'rule-write'

  const ctx: ClassifyContext = {
    tool, command, workspaceRoot, home, resolvePath,
    classifyNested: (nested) => classify(tool, { command: nested }, workspaceRoot, resolvePath),
  }
  for (const [partIndex, part] of parts.entries()) classifyPart(state, ctx, part, partIndex)
  applyWholeCommandRules(state, command)

  return {
    tool,
    cls: state.cls,
    fingerprint: fingerprintOf(tool, command, parts, ops, state),
    commandPart: state.opaque ? command.trim() : parts.map((p) => words(p).join(' ')).sort().join(' ; '),
    parts,
    paths: state.paths,
    hosts: state.hosts,
    opaque: state.opaque,
    insideWorkspace: state.insideWorkspace,
    summary: command.trim() || tool,
  }
}

/** A path tool (`read`, `write`, `edit`): the class comes from the one path it names. */
function classifyFileTool(
  tool: string,
  directPath: string,
  workspaceRoot: string,
  resolvePath: (p: string, home?: string) => string,
  home: string,
): ClassifiedCall {
  // A relative tool path resolves against the workspace root, exactly like a
  // bash argument — otherwise `write reports/a.md` is misread as outside-workspace.
  const p = resolvePath(resolveRelative(directPath, workspaceRoot), home)
  let cls: EffectClass = classifyPath(p, workspaceRoot)
  // Reading outside the workspace is what Workspace Write allows too; secrets stay denied (classifyPath).
  if (tool === 'read' && cls === 'outside-workspace') cls = 'read-only'
  return {
    tool,
    cls,
    fingerprint: `${tool}:${p}`,
    commandPart: tool,
    parts: [`${tool} ${directPath}`],
    paths: [p],
    hosts: [],
    opaque: false,
    insideWorkspace: cls === 'workspace-write',
    summary: `${tool} ${p}`,
  }
}

/** Fold one subcommand of a compound command into the call state. */
function classifyPart(state: CallState, ctx: ClassifyContext, part: string, partIndex: number): void {
  const argv = commandWords(part)
  const cmd = argv[0] ?? ''
  if (!cmd) return // a bare grammar word (`done`, `fi`)
  if (DOCKER_DESTRUCTIVE.test(part)) { state.cls = stricter(state.cls, 'destructive'); state.insideWorkspace = false }
  if (cmd === 'cd' || cmd === 'pushd') {
    const dest = argv.slice(1).find((a) => !a.startsWith('-'))
    if (dest) state.cwd = ctx.resolvePath(resolveRelative(dest, state.cwd), ctx.home)
  }
  const targets = [...redirectTargets(part)]
  // Environment dumps hand every API key and token in the process environment to
  // the model (and its provider): a secrets read, whatever the command is called.
  if (dumpsEnvironment(cmd, argv)) state.cls = 'secrets'
  // A2: forms where a read-only-looking command runs or writes something unseen.
  if (hidesExecution(cmd, argv)) state.opaque = true
  // bash's /dev/tcp and /dev/udp open sockets from a plain redirect.
  if (/\/dev\/(?:tcp|udp)\//.test(part)) state.cls = stricter(state.cls, 'network')
  // A redirect is a write regardless of which command produced it — `echo hi >
  // out.txt` writes out.txt even though echo itself is read-only.
  if (targets.length > 0) state.cls = stricter(state.cls, 'workspace-write')

  applyCommandKind(state, ctx, part, partIndex, argv, cmd)

  const partPaths = classifyOperands(state, ctx, part, argv, cmd, targets)
  if ((DESTRUCTIVE.has(cmd) || SERVICE.has(cmd)) && partPaths === 0) state.insideWorkspace = false
  for (const h of hostsIn(part)) {
    state.hosts.push(h)
    if (state.cls !== 'secrets') state.cls = stricter(state.cls, 'network')
  }
}

/** Rules about the command as a whole, applied after every part is classified. */
function applyWholeCommandRules(state: CallState, command: string): void {
  // The guard's own control API (tier, rulesheet, revoke). The host authenticates /api
  // requests, but the agent must never be one `curl` away from them either: a command
  // that names the API is a rule-write, which is never auto-allowed or reviewable.
  if (namesGuardApi(command)) { state.cls = 'rule-write'; state.insideWorkspace = false }
  // Unreadable code (heredocs, `-c`, substitutions) is judged by what its text says it does, not blocked for being unreadable.
  if (state.opaque && state.cls !== 'secrets' && DANGER_TEXT.test(command)) { state.cls = stricter(state.cls, 'destructive'); state.insideWorkspace = false }
  if (state.cls === 'destructive' && state.paths.length === 0) state.insideWorkspace = false // nothing proves it stays inside
}

/**
 * Fingerprint = normalized AST + resolved targets (PLAN §4.5). Without the
 * resolved target, a grant for `cp a b` carries over when `b` resolves
 * somewhere else.
 */
function fingerprintOf(tool: string, command: string, parts: string[], ops: string[], state: CallState): string {
  if (state.opaque) return `${tool}:opaque:${command.trim()}`
  const { paths, hosts } = state
  return `${tool}:${parts.map((p, i) => words(p).join(' ') + (i < ops.length ? ` ${ops[i]} ` : '')).join('').trim()}` +
    (paths.length > 0 ? ` @ ${[...new Set(paths)].sort().join(', ')}` : '') +
    (hosts.length > 0 ? ` -> ${[...new Set(hosts)].sort().join(', ')}` : '')
}
