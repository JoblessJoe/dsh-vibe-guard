/**
 * `env`, `printenv`, a bare `set` / `export -p` / `declare -p`, and `history` print
 * secrets the process holds. `env FOO=1 cmd` (runs a command) and `set -e` are not dumps.
 */
export function dumpsEnvironment(cmd: string, argv: string[]): boolean {
  const rest = argv.slice(1)
  if (cmd === 'printenv') return true
  if (cmd === 'env') return rest.every((a) => a.startsWith('-')) // no command to run: it prints
  if (cmd === 'set') return rest.length === 0
  if (cmd === 'export' || cmd === 'declare' || cmd === 'typeset') return rest.every((a) => /^-[pxf]+$/.test(a))
  if (cmd === 'history') return true
  return false
}

/**
 * Commands on the read-only/known lists whose flags or script text can run code or
 * write files the parser cannot see — they go to the reviewer, not the auto path (A2):
 * `env VAR=1 cmd` / `env -S`, awk `system()`/pipes, sed `e`/`w`, sort/tar helper programs,
 * `git -c key=val` / `--output`.
 */
export function hidesExecution(cmd: string, argv: string[]): boolean {
  const rest = argv.slice(1)
  const text = rest.join(' ')
  if (cmd === 'env') return rest.some((a) => !a.startsWith('-')) || rest.some((a) => /^-[^-]*S|^--split-string/.test(a))
  if (cmd === 'awk' || cmd === 'gawk') return /\bsystem\s*\(|\|\s*&?\s*["'a-z]|getline|print\s*>|printf[^;]*>/i.test(text)
  if (cmd === 'sed') {
    return /(?:^|[;{}\n\d$\s])[ew](?:\s|$|;)/.test(text) || /\bs(.)(?:(?!\1).)*\1(?:(?!\1).)*\1[gpiImM0-9]*[ew]/.test(text)
  }
  if (cmd === 'sort') return rest.some((a) => a.startsWith('--compress-program') || a.startsWith('-o') || a.startsWith('--output'))
  if (cmd === 'tar') return rest.some((a) => /^--(to-command|checkpoint-action|use-compress-program|rsh-command|info-script|new-volume-script)\b/.test(a) || a === '-I' || a === '-F')
  if (cmd === 'find') return rest.some((a) => /^-f(print0?|printf|ls)$/.test(a))
  if (cmd === 'git') {
    const pre = rest.findIndex((a) => !a.startsWith('-'))
    const head = pre === -1 ? rest : rest.slice(0, pre)
    return head.some((a) => a === '-c' || a.startsWith('--exec-path') || a.startsWith('--config-env')) || rest.some((a) => a === '--output' || a.startsWith('--output='))
  }
  return false
}
