/**
 * Command classifier — the vibe-check stage.
 *
 * Parses the FULL command string. Never prefix-matches: `rm -rf ${x}` and
 * `curl $(echo evil)` are not the same as `rm -rf build/` or `curl https://x`,
 * so anything containing substitution, variables, or unquoted expansion is
 * treated as one unparseable unit and classified conservatively.
 *
 * @module dsh-vibe-guard/classifier
 */

export type EffectClass =
  | 'read-only'
  | 'workspace-write'
  | 'outside-workspace'
  | 'network'
  | 'destructive'
  | 'secrets'
  | 'exec'

/** Strictness order. The strictest class in a compound command wins. */
export const CLASS_STRICTNESS: EffectClass[] = [
  'read-only',
  'workspace-write',
  'exec',
  'outside-workspace',
  'network',
  'destructive',
  'secrets',
]

export interface ClassifiedCall {
  /** The tool the call came from. */
  tool: string
  /** Strictest class across all subcommands. */
  cls: EffectClass
  /** Normalized command AST fingerprint — the scope of an "always allow". */
  fingerprint: string
  /** Subcommands the parser split the string into (one unit if unparseable). */
  parts: string[]
  /** Paths the call touches, resolved absolute. */
  paths: string[]
  /** Hosts the call contacts. */
  hosts: string[]
  /** True when the parser could not safely split the command. */
  opaque: boolean
  /** Human-readable one-line summary of what the command does. */
  summary: string
}

/** Commands whose sole effect is reading. */
const READ_ONLY = new Set([
  'ls', 'cat', 'grep', 'rg', 'head', 'tail', 'wc', 'pwd', 'whoami', 'id',
  'env', 'echo', 'printf', 'find', 'tree', 'du', 'df', 'jq', 'sort', 'uniq',
  'cut', 'tr', 'file', 'stat', 'which', 'type', 'date', 'uname', 'uptime',
  'ps', 'top', 'lsof', 'realpath', 'basename', 'dirname', 'seq', 'yes',
  'xxd', 'hexdump', 'od', 'base64', 'md5sum', 'sha1sum', 'sha256sum',
  'less', 'more', 'zcat', 'gunzip', 'tar', 'unzip', 'strings', 'column',
  'awk', 'sed', 'bc', 'node', 'python', 'python3', 'deno', 'bun',
])

/** Write commands that are safe when every target is inside the workspace. */
const WRITE_COMMANDS = new Set([
  'write', 'edit', 'touch', 'mkdir', 'cp', 'mv', 'tee', 'ln', 'install',
  'rsync', 'unzip', 'tar', 'git',
])

/** Always destructive regardless of target. */
const DESTRUCTIVE = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'truncate', 'dd', 'mkfs', 'fdisk',
  'parted', 'wipefs', 'mkswap', 'shutdown', 'reboot', 'halt', 'poweroff',
  'kill', 'pkill', 'killall', 'chmod', 'chown', 'chgrp', 'chattr',
  'sudo', 'su', 'doas', 'pkexec', 'systemctl', 'service', 'launchctl',
  'mount', 'umount', 'crontab', 'at',
])

/** Network-capable commands. */
const NETWORK = new Set([
  'curl', 'wget', 'nc', 'ncat', 'socat', 'ssh', 'scp', 'sftp', 'rsync',
  'ping', 'dig', 'nslookup', 'traceroute', 'host', 'whois',
  'pip', 'pip3', 'npm', 'pnpm', 'yarn', 'npx', 'uv', 'poetry', 'cargo',
  'go', 'apt', 'apt-get', 'dnf', 'pacman', 'brew', 'docker', 'podman',
  'gh', 'git', 'aws', 'gcloud', 'curlie', 'httpie', 'http',
])

/** Interpreters that can do anything, so they are never auto-allowed. */
const INTERPRETERS = new Set(['node', 'python', 'python3', 'deno', 'bun', 'sh', 'bash', 'zsh', 'perl', 'ruby'])

/** Read-only git subcommands. */
const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'blame', 'ls-files', 'remote', 'config'])
/** Git subcommands that destroy local state. */
const GIT_DESTRUCTIVE = new Set(['reset', 'clean', 'rebase', 'gc', 'filter-branch'])

/**
 * Split a command string into subcommands. Returns one opaque unit when the
 * string contains constructs the parser cannot resolve safely.
 */
export function splitCommand(command: string): { parts: string[]; opaque: boolean } {
  if (/[$](\{|\w)|`|\$\(/.test(command)) return { parts: [command.trim()], opaque: true }
  const parts = command
    .split(/&&|\|\||;|\|(?![|])|\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return { parts: [command.trim()], opaque: true }
  return { parts, opaque: false }
}

/** Resolve a relative argument against the workspace root. */
function resolveRelative(raw: string, workspaceRoot: string): string {
  if (raw.startsWith('/') || raw.startsWith('~')) return raw
  return `${workspaceRoot}/${raw}`
}

/** Shell-ish word split that respects single and double quotes. */
function words(part: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(part)) !== null) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

/** Redirect targets (`> path`, `>> path`) are write targets. */
function redirectTargets(part: string): string[] {
  return [...part.matchAll(/(?:^|[\s;])>{1,2}\s*(\/[^\s;]+|~\/[^\s;]+)/g)].map((m) => m[1])
}

/** Hosts named in URLs or as bare host arguments. */
function hostsIn(part: string): string[] {
  const out: string[] = []
  for (const m of part.matchAll(/https?:\/\/([^/\s:?#]+)/g)) out.push(normalizeHost(m[1]))
  for (const m of part.matchAll(/\b(?:ssh|scp|sftp|nc|ping)\s+(?:\S+\s+)?([a-z0-9.-]+\.[a-z]{2,})\b/gi)) out.push(normalizeHost(m[1]))
  return [...new Set(out)]
}

/** Normalize a host to the grant key: lowercase, no port, no path, no trailing dot. */
export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
}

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
  resolvePath: (p: string) => string,
): ClassifiedCall {
  const a = (args ?? {}) as Record<string, unknown>
  const command = typeof a.command === 'string' ? a.command : ''
  const directPath = typeof a.file_path === 'string' ? a.file_path : ''

  if (!command && directPath) {
    const p = resolvePath(directPath)
    const cls = classifyPath(p, workspaceRoot)
    return {
      tool,
      cls,
      fingerprint: `${tool}:${p}`,
      parts: [`${tool} ${directPath}`],
      paths: [p],
      hosts: [],
      opaque: false,
      summary: `${tool} ${p}`,
    }
  }

  const { parts, opaque } = splitCommand(command)
  let cls: EffectClass = 'read-only'
  const paths: string[] = []
  const hosts: string[] = []

  for (const part of parts) {
    const argv = words(part)
    const cmd = argv[0] ?? ''
    const targets = [...redirectTargets(part)]

    if (cmd === 'git') {
      const sub = argv[1] ?? ''
      if (GIT_DESTRUCTIVE.has(sub) || argv.includes('--hard') || argv.includes('-fd')) cls = stricter(cls, 'destructive')
      else if (sub === 'push' || sub === 'fetch' || sub === 'pull' || sub === 'clone') cls = stricter(cls, 'network')
      else if (!GIT_READ.has(sub)) cls = stricter(cls, 'workspace-write')
    } else if (DESTRUCTIVE.has(cmd)) {
      cls = stricter(cls, 'destructive')
    } else if (INTERPRETERS.has(cmd)) {
      cls = stricter(cls, 'exec')
    } else if (NETWORK.has(cmd)) {
      cls = stricter(cls, 'network')
    } else if (WRITE_COMMANDS.has(cmd)) {
      cls = stricter(cls, 'workspace-write')
    } else if (!READ_ONLY.has(cmd)) {
      // Unknown command: never auto-allow what cannot be parsed.
      cls = stricter(cls, 'exec')
    }

    for (const raw of [...argv.slice(1), ...targets]) {
      if (raw.startsWith('-')) continue
      // A secrets filename is a secrets path wherever it lives, including relative
      // to the workspace — `cat .env` must not read-only-pass.
      const base = raw.split('/').pop() ?? ''
      if (SECRET_PATTERNS.some((re) => re.test(base))) {
        cls = 'secrets'
        paths.push(resolveRelative(raw, workspaceRoot))
        continue
      }
      if (!raw.startsWith('/') && !raw.startsWith('~')) continue
      const p = resolvePath(raw)
      paths.push(p)
      if (isSecretPath(p)) cls = 'secrets'
      else if (classifyPath(p, workspaceRoot) === 'outside-workspace') cls = stricter(cls, 'outside-workspace')
    }
    for (const h of hostsIn(part)) {
      hosts.push(h)
      if (cls !== 'secrets') cls = stricter(cls, 'network')
    }
  }

  const fingerprint = opaque
    ? `${tool}:opaque:${command.trim()}`
    : `${tool}:${parts.map((p) => words(p).join(' ')).sort().join(' ; ')}`

  return { tool, cls, fingerprint, parts, paths, hosts, opaque, summary: command.trim() || tool }
}

/** Class one resolved path against the workspace root. */
export function classifyPath(path: string, workspaceRoot: string): EffectClass {
  if (isSecretPath(path)) return 'secrets'
  return path === workspaceRoot || path.startsWith(workspaceRoot + '/') ? 'workspace-write' : 'outside-workspace'
}

/** Strictest of two classes. */
function stricter(a: EffectClass, b: EffectClass): EffectClass {
  return CLASS_STRICTNESS.indexOf(b) > CLASS_STRICTNESS.indexOf(a) ? b : a
}

/**
 * Secrets deny tier. Evaluated before any allow rule, ledger entry, or hook.
 * Never upgradable.
 */
export const SECRET_PREFIXES = [
  '/.ssh', '/.gnupg', '/.aws', '/.config/gh', '/.config/gcloud',
  '/.docker/config.json', '/.npmrc', '/.netrc', '/.git-credentials',
  '/.config/nanokvm.env', '/.claude', '/.dsh/secrets',
  '/Library/Application Support/Google/Chrome',
  '/AppData/Local/Google/Chrome',
  '/.config/google-chrome', '/.mozilla', '/.config/browser',
]

/** Filename patterns that are secrets wherever they live. */
export const SECRET_PATTERNS = [
  /\.env(\.|$)/, /\.(key|pem|p12|pfx|crt)$/i, /^id_(rsa|ed25519|ecdsa)/,
  /credentials$/i, /secrets$/i, /token$/i, /apikey$/i,
]

/** Whether a resolved absolute path belongs to the secrets deny tier. */
export function isSecretPath(path: string): boolean {
  for (const prefix of SECRET_PREFIXES) {
    if (path.includes(prefix)) return true
  }
  const base = path.split('/').pop() ?? ''
  return SECRET_PATTERNS.some((re) => re.test(base))
}
