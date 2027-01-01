import type { CallState, ClassifyContext } from './call-state.ts'
import { stricter } from './effect-class.ts'
import {
  DATA_FLAG, DESTRUCTIVE, PATTERN_CMDS, READ_ONLY, SYSTEM_DIR, WRITE_COMMANDS,
} from './command-vocabulary.ts'
import { dotenvUsable } from './dotenv-usage.ts'
import { decompressWrite, inPlaceWrite } from './file-mutations.ts'
import { classifyPath, resolveRelative } from './paths.ts'
import { isRedirectToken, isStandardSink } from './redirects.ts'
import { isSecretPath, matchesSecretName } from './secret-paths.ts'

/**
 * Every non-flag argument is a potential target. Resolve it against the
 * workspace root before classifying — `cp x ../../etc/y` is not a
 * workspace write, and skipping relative arguments is the most common way
 * a sandbox escape actually happens. Returns how many operands were counted
 * as (non-secret) paths.
 */
export function classifyOperands(state: CallState, ctx: ClassifyContext, part: string, argv: string[], cmd: string, targets: string[]): number {
  const operands = [...argv.slice(1), ...targets]
  const firstPositional = operands.find((a) => !a.startsWith('-'))
  let partPaths = 0
  for (const [operandIndex, raw0] of operands.entries()) {
    if (classifyOperand(state, ctx, { part, argv, cmd, targets, operands, operandIndex, raw0, firstPositional })) partPaths++
  }
  return partPaths
}

interface OperandSite {
  part: string
  argv: string[]
  cmd: string
  targets: string[]
  operands: string[]
  operandIndex: number
  raw0: string
  firstPositional: string | undefined
}

/** `.env` files may be used and piped, not displayed (see dotenv-usage.ts). */
const DOTENV_NAME = /^(\.env|[\w-]+\.env)/

/** Judge one operand; true when it was counted as an ordinary path (not skipped, not a secret). */
function classifyOperand(state: CallState, ctx: ClassifyContext, site: OperandSite): boolean {
  const { part, argv, cmd, targets, operands, operandIndex, raw0, firstPositional } = site
  const { workspaceRoot, home } = ctx
  const raw = /^(?:of|if)=./.test(raw0) ? raw0.slice(raw0.indexOf('=') + 1) : raw0
  if (raw.startsWith('-')) return false
  if (isRedirectToken(raw)) return false // already handled as a redirect target, not a file argument
  if (isStandardSink(raw)) return false // `> /dev/null` splits into two words in words()
  const p = ctx.resolvePath(resolveRelative(raw, state.cwd), home)
  // A secrets filename is a secrets path wherever it lives, including relative
  // to the workspace — `cat .env` must not read-only-pass.
  const base = raw.split('/').pop() ?? ''
  // `grep credentials src`, `curl -d '{"max_tokens":1}'` and `--data x` carry words, not files.
  const pattern = PATTERN_CMDS.has(cmd) && raw0 === firstPositional && !argv.some((a) => a === '-e' || a === '-f' || a.startsWith('--regexp'))
  const loose = !pattern && !DATA_FLAG.test(operands[operandIndex - 1] ?? '') && /^[\w.@%+=:,~\/-]+$/.test(raw) && (raw.includes('/') || /\.\w+$/.test(raw))
  const usableDotenv = DOTENV_NAME.test(base) && dotenvUsable(cmd, part, ctx.command)
  if (matchesSecretName(base, loose) && !usableDotenv) {
    state.cls = 'secrets'
    state.paths.push(p)
    return false
  }
  state.paths.push(p)
  // Writing into system directories is never ordinary project work.
  if (SYSTEM_DIR.test(p) && (targets.includes(raw0) || WRITE_COMMANDS.has(cmd) || DESTRUCTIVE.has(cmd) || inPlaceWrite(part) || decompressWrite(part))) { state.cls = stricter(state.cls, 'destructive'); state.insideWorkspace = false }
  if (state.cls === 'destructive' && /(^|\/)\.git(\/|$)/.test(p)) state.insideWorkspace = false // deleting the repo's own history
  if (isSecretPath(p, home, loose) && !usableDotenv) state.cls = 'secrets'
  else if (classifyPath(p, workspaceRoot, home) === 'outside-workspace' && !(READ_ONLY.has(cmd) && !targets.includes(raw0) && cmd !== 'find' && cmd !== 'tar' && !inPlaceWrite(part) && !decompressWrite(part))) {
    state.cls = stricter(state.cls, 'outside-workspace')
    state.insideWorkspace = false
  }
  return true
}
