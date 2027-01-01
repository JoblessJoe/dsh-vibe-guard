import { INTERPRETERS } from './command-vocabulary.ts'

/** `$?` is the last exit code: it cannot smuggle a command or a path, so it is not opaque. */
function isExitStatus(command: string, i: number): boolean {
  return command[i + 1] === '?'
}

/**
 * `${PIPESTATUS[n]}` is an exit code, like `$?`. Other variables stay opaque: `echo $API_KEY`
 * would print an environment secret into the agent's context (BUG-31).
 */
function isExitStatus2(command: string, i: number): boolean {
  return /^\$\{PIPESTATUS\[\d+\]\}/.test(command.slice(i))
}

/**
 * True when `command[i]` is escaped by an ODD run of backslashes: `\$` and
 * `` \` `` are literal characters in bash, not expansion (BUG-68). `\\$` —
 * an escaped backslash FOLLOWED by a dollar — is a real expansion and stays
 * opaque, which the odd/even count captures.
 */
function isEscaped(command: string, i: number): boolean {
  let n = 0
  for (let j = i - 1; j >= 0 && command[j] === '\\'; j--) n++
  return n % 2 === 1
}

/**
 * Skip an arithmetic expansion `$((...))`: pure math, no execution, no
 * expansion (BUG-68). Returns the index AFTER the closing `))`, or -1 when
 * the expansion is unterminated. The caller appends the skipped text so the
 * word survives intact for path/operand analysis.
 */
function skipArithmetic(command: string, i: number): number {
  if (command[i] !== '$' || command[i + 1] !== '(' || command[i + 2] !== '(' || isEscaped(command, i)) return -2 // not an arithmetic expansion
  const close = command.indexOf('))', i + 3)
  if (close === -1) return -1
  const body = command.slice(i + 3, close)
  // Bash runs command substitution INSIDE `$((...))` (`echo $(( $(whoami) ))`
  // executes), and `$x` references expand too — anything with a `$` or a
  // backtick inside is not provably inert (BUG-68).
  if (/[$`]/.test(body)) return -2
  return close + 2
}

/**
 * A heredoc starting at `command[i]` (`<<` / `<<-`): whether it makes the command
 * opaque, and the index to resume scanning from (the body is skipped, not scanned
 * as code). Null when `<<` is not followed by a delimiter.
 */
function readHeredoc(command: string, i: number, current: string): { opaque: boolean; resumeAt: number } | null {
  const m = /^<<-?\s*(?:"([^"]*)"|'([^']*)'|([^\s;|&<]+))/.exec(command.slice(i))
  if (m === null) return null
  const delim = m[1] ?? m[2] ?? m[3] ?? ''
  const quoted = m[1] !== undefined || m[2] !== undefined
  const cmdWord = current.trim().split(/\s+/)[0] ?? ''
  const opaque = !quoted || INTERPRETERS.has(cmdWord)
  // Skip the body: from the next newline through the delimiter line.
  const nl = command.indexOf('\n', i + m[0].length)
  if (nl === -1) return { opaque, resumeAt: command.length } // unterminated: nothing readable left
  let lineStart = nl + 1
  let end = -1
  while (lineStart <= command.length) {
    const lineEnd = command.indexOf('\n', lineStart)
    const line = command.slice(lineStart, lineEnd === -1 ? command.length : lineEnd)
    if (line.trim() === delim) { end = lineEnd; break }
    if (lineEnd === -1) break
    lineStart = lineEnd + 1
  }
  // The operator, delimiter and body are dropped from the part; the part
  // ends where the heredoc ended (its effect is the command + redirects).
  // `end - 1` leaves the delimiter's trailing newline to the separator
  // branch, so a command after the heredoc starts its own part.
  return { opaque, resumeAt: end === -1 ? command.length : end - 1 }
}

/**
 * Split a command string into subcommands. Returns one opaque unit when the
 * string contains constructs the parser cannot resolve safely.
 *
 * Heredocs (BUG-66): `<< 'EOF' … EOF` passes its body as literal DATA to the
 * command's stdin, so the body is skipped without being scanned as code — a
 * markdown snippet full of backticks and `$` must not turn `cat >> notes.md`
 * into an unparseable ask. Two exceptions stay opaque: an UNQUOTED delimiter
 * (bash expands `$VAR`/`$(...)` inside the body, so it can run code) and a
 * heredoc feeding an interpreter (`bash << 'EOF'` — the body IS the program).
 */
export function splitCommand(command: string): { parts: string[]; opaque: boolean; ops: string[] } {
  const parts: string[] = []
  // R18: ops[i] is the operator that follows parts[i] (`;` `|` `||` `&&` `&`, newline = `;`).
  const ops: string[] = []
  let openOp = false
  let current = ''
  let quote: string | null = null
  let opaque = false

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote !== null) {
      if (ch === quote) quote = null
      else if (quote === '"' && !isEscaped(command, i)) {
        // `$((...))` inside double quotes is arithmetic, not substitution (BUG-68).
        const arith = skipArithmetic(command, i)
        if (arith !== -2) {
          if (arith === -1) opaque = true // unterminated arithmetic expansion
          else { current += command.slice(i, arith); i = arith - 1; continue }
        } else if ((ch === '$' && !isExitStatus(command, i) && !isExitStatus2(command, i)) || ch === '`') opaque = true
      }
      current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue }
    // A word-leading `#` outside quotes starts a comment: the rest of the line
    // is data, not code (BUG-68). Bash only treats a word-INITIAL `#` as a
    // comment, so `foo#bar` keeps its `#`.
    if (ch === '#' && (i === 0 || /\s/.test(command[i - 1]))) {
      const nl = command.indexOf('\n', i)
      i = nl === -1 ? command.length : nl - 1 // the newline still acts as a separator
      continue
    }
    // Here-string into an interpreter (`bash <<< "curl x"`): the string IS the program (A2).
    if (ch === '<' && command.startsWith('<<<', i) && INTERPRETERS.has(current.trim().split(/\s+/)[0] ?? '')) opaque = true
    // Heredoc introducer: `<<`, `<<-`, with a quoted or bare delimiter.
    if (ch === '<' && command[i + 1] === '<' && command[i + 2] !== '<' && command[i - 1] !== '<') {
      const heredoc = readHeredoc(command, i, current)
      if (heredoc !== null) {
        if (heredoc.opaque) opaque = true
        i = heredoc.resumeAt
        continue
      }
    }
    // `$((...))` is pure arithmetic — no execution, no expansion (BUG-68).
    const arith = skipArithmetic(command, i)
    if (arith !== -2) {
      if (arith === -1) { opaque = true; current += ch; continue } // unterminated
      current += command.slice(i, arith)
      i = arith - 1
      continue
    }
    // `\$` and `` \` `` are literal characters; an odd backslash run is what
    // makes them literal (BUG-68). `\\$` — escaped backslash, real expansion —
    // still sets opaque.
    if (!isEscaped(command, i) && ((ch === '$' && !isExitStatus(command, i) && !isExitStatus2(command, i)) || ch === '`')) { opaque = true; current += ch; continue }
    // `<(cmd)` / `>(cmd)` run a command the parser cannot see into (A2).
    if ((ch === '<' || ch === '>') && command[i + 1] === '(' && !isEscaped(command, i)) { opaque = true; current += ch; continue }
    if (ch === '\n' || ch === ';' || ch === '|' || ch === '&') {
      const next = command[i + 1] ?? ''
      const prev = command[i - 1] ?? ''
      // `2>&1` and `>&2` are descriptor dupes, not backgrounding separators: the `&`
      // sits between `>` and a number, so splitting here would turn a redirect into a
      // second "subcommand" whose first word is `>1` — an unknown binary → ask.
      if (ch === '&' && (prev === '>' || next === '>')) { current += ch; continue }
      if (current.trim() !== '') { parts.push(current.trim()); ops.push(ch === '\n' ? ';' : ch); openOp = true }
      else if (openOp && ch !== '\n') ops[ops.length - 1] += ch // `&&`, `||`
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim() !== '') parts.push(current.trim())
  if (quote !== null) opaque = true // an unterminated quote: the parser cannot read the rest
  return finishSplit(command, parts, ops, opaque)
}

/** Settle the degenerate cases: nothing to run, or only comments. */
function finishSplit(command: string, parts: string[], ops: string[], opaque: boolean): { parts: string[]; opaque: boolean; ops: string[] } {
  if (parts.length === 0) {
    if (command.trim() === '') return { parts: [command], opaque: true, ops }
    // A command that is only comments and whitespace does nothing, and that is
    // provable — not an unparseable unit (BUG-68).
    if (/^\s*(?:#[^\n]*\n?)+\s*$/.test(command)) return { parts: [], opaque: false, ops }
    return { parts: [command.trim()], opaque: true, ops }
  }
  return { parts, opaque, ops }
}
