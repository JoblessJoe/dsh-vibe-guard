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

import { lstatSync, readlinkSync } from 'node:fs'
import { dirname, resolve as pathResolve } from 'node:path'

export type EffectClass =
  | 'read-only'
  | 'workspace-write'
  | 'outside-workspace'
  | 'network'
  | 'destructive'
  | 'secrets'
  | 'exec'
  | 'rule-write'

/** Strictness order. The strictest class in a compound command wins. */
export const CLASS_STRICTNESS: EffectClass[] = [
  'read-only',
  'workspace-write',
  'exec',
  'outside-workspace',
  'network',
  'destructive',
  'rule-write',
  'secrets',
]

/**
 * The tool that writes rules. Its own class is `rule-write`, which can never be
 * auto-allowed: the agent may propose a rule, only a confirmed call writes one.
 * Enforced in Policy.resolve, not by prompt politeness.
 */
export const RULE_TOOL = 'vibe_guard_rule'

export interface ClassifiedCall {
  /** The tool the call came from. */
  tool: string
  /** Strictest class across all subcommands. */
  cls: EffectClass
  /** Normalized command AST fingerprint — the scope of an "always allow". */
  fingerprint: string
  /** The normalized command AST without tool, paths and hosts — what a rule action is matched against. */
  commandPart: string
  /** Subcommands the parser split the string into (one unit if unparseable). */
  parts: string[]
  /** Paths the call touches, resolved absolute. */
  paths: string[]
  /** Hosts the call contacts. */
  hosts: string[]
  /** True when every resolved path stays inside the workspace root. */
  insideWorkspace: boolean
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

/**
 * A package manager only touches the network when it resolves or publishes a package.
 * `npm test` is a local runner — classing every npm call as network is what made the
 * plugin feel hostile. Only these subcommands reach the registry.
 */
const PACKAGE_MANAGERS = new Set(['pip', 'pip3', 'npm', 'pnpm', 'yarn', 'npx', 'uv', 'poetry', 'cargo', 'go'])
const RESOLVES_PACKAGES = new Set([
  'install', 'i', 'ci', 'add', 'remove', 'uninstall', 'update', 'upgrade', 'fetch',
  'publish', 'search', 'view', 'outdated', 'get', 'download', 'pull',
])

/**
 * Known build/test runners. They execute arbitrary project code, so they are still
 * `exec`, but the command itself is parsed and its effect is bounded by the sandbox —
 * `npm test` should not need a prompt. An unknown binary is not in this set and stays
 * ask, because the classifier cannot tell what it does.
 */
const TOOLCHAIN = new Set([
  'npm', 'pnpm', 'yarn', 'npx', 'make', 'cargo', 'go', 'pytest', 'tsx', 'tsc',
  'eslint', 'prettier', 'ruff', 'black', 'pytest3', 'vite', 'jest',
])

/** Read-only git subcommands. */
const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'blame', 'ls-files', 'remote'])
/** Git subcommands that destroy local state. */
const GIT_DESTRUCTIVE = new Set(['reset', 'clean', 'rebase', 'gc', 'filter-branch'])

/**
 * Split a command string into subcommands. Returns one opaque unit when the
 * string contains constructs the parser cannot resolve safely.
 */
export function splitCommand(command: string): { parts: string[]; opaque: boolean } {
  const parts: string[] = []
  let current = ''
  let quote: string | null = null
  let opaque = false

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote !== null) {
      if (ch === quote) quote = null
      else if (quote === '"' && (ch === '$' || ch === '`')) opaque = true
      current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue }
    if (ch === '$' || ch === '`') { opaque = true; current += ch; continue }
    if (ch === '\n' || ch === ';' || ch === '|' || ch === '&') {
      const next = command[i + 1] ?? ''
      const prev = command[i - 1] ?? ''
      // `2>&1` and `>&2` are descriptor dupes, not backgrounding separators: the `&`
      // sits between `>` and a number, so splitting here would turn a redirect into a
      // second "subcommand" whose first word is `>1` — an unknown binary → ask.
      if (ch === '&' && (prev === '>' || next === '>')) { current += ch; continue }
      if (current.trim() !== '') parts.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim() !== '') parts.push(current.trim())
  if (quote !== null) opaque = true // an unterminated quote: the parser cannot read the rest
  if (parts.length === 0) return { parts: [command.trim()], opaque: true }
  return { parts, opaque }
}

/** Resolve a relative argument against the workspace root, normalizing `..` segments. */
function resolveRelative(raw: string, workspaceRoot: string): string {
  if (raw.startsWith('/') || raw.startsWith('~')) return raw
  return pathResolve(workspaceRoot, raw)
}

/** Shell-ish word split that respects single and double quotes. */
function words(part: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(part)) !== null) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

/**
 * Standard sinks and descriptor dupes are not file writes. `grep x 2>/dev/null`
 * and `cmd > /dev/null 2>&1` must stay read-only: the sink is the kernel's null
 * device, not a path the agent writes to, and `>&1` duplicates a descriptor
 * rather than opening anything (BUG-28).
 */
const STANDARD_SINKS = new Set([
  '/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr', '/dev/tty',
  '/dev/fd/0', '/dev/fd/1', '/dev/fd/2',
])

function isStandardSink(target: string): boolean {
  if (/^&\d+$/.test(target)) return true // `>&1`, `2>&1`
  const t = target.startsWith('file:') ? target.slice(5) : target
  return STANDARD_SINKS.has(t)
}

/** A shell redirect token (`2>/dev/null`, `>out.txt`, `>&1`), not a command argument. */
function isRedirectToken(word: string): boolean {
  return /^[0-9]*(?:[<>]|&[0-9]+$)/.test(word)
}

/** Redirect targets (`2>/dev/null`, `> path`, `>> path`) are write targets, relative or absolute. */
function redirectTargets(part: string): string[] {
  return [...part.matchAll(/(?:^|[\s;])[0-9]*>{1,2}\s*("([^"]+)"|'([^']+)'|([^\s;]+))/g)]
    .map((m) => m[2] ?? m[3] ?? m[4])
    .filter((t) => t !== undefined && t !== '' && !isStandardSink(t))
}

/**
 * In-place writers: `sed -i`, `awk -i inplace`, `perl -i` rewrite the file they
 * "read", so a part containing them is a write, not a read.
 */
function inPlaceWrite(part: string): boolean {
  const argv = words(part)
  if (!['sed', 'awk', 'perl', 'ruby'].includes(argv[0] ?? '')) return false
  return argv.some((a) => a === '-i' || a === '--in-place' || a.startsWith('-i:') || a === '-i inplace')
}

/**
 * Hosts named in URLs or as bare host arguments. Bare hosts (a Tailscale name,
 * `pi`, `backupjo`) have no TLD, so they must be captured too — otherwise a
 * grant for `ssh pi` can never be keyed on a host and the network tier is
 * skipped entirely.
 */
function hostsIn(part: string): string[] {
  const out: string[] = []
  for (const m of part.matchAll(/https?:\/\/([^/\s:?#]+)/g)) out.push(normalizeHost(m[1]))
  const argv = words(part)
  const cmd = argv[0] ?? ''
  if (['ssh', 'scp', 'sftp', 'nc', 'ncat', 'ping', 'dig', 'nslookup', 'mosh'].includes(cmd)) {
    for (const a of argv.slice(1)) {
      if (a.startsWith('-')) continue
      // `-p 2222`, `-i key`, `user@host`, `[host]`, `host:path`
      const host = a.replace(/^[\[\]]+$/, '').split('@').pop()?.split(':')[0]?.split('/')[0]
      if (host === undefined || /^\d+$/.test(host)) continue // a port, not a host
      if (/^[a-z0-9][a-z0-9._-]*$/i.test(host) && host !== 'localhost') {
        out.push(normalizeHost(host))
        break
      }
    }
  }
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
  resolvePath: (p: string, home?: string) => string,
): ClassifiedCall {
  const a = (args ?? {}) as Record<string, unknown>
  const command = typeof a.command === 'string' ? a.command : ''
  const directPath = typeof a.file_path === 'string' ? a.file_path : ''
  const home = process.env.HOME ?? ''

  if (!command && directPath) {
    // A relative tool path resolves against the workspace root, exactly like a
    // bash argument — otherwise `write reports/a.md` is misread as outside-workspace.
    const p = resolvePath(resolveRelative(directPath, workspaceRoot), home)
    const cls = classifyPath(p, workspaceRoot)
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

  const { parts, opaque: unparseable } = splitCommand(command)
  let opaque = unparseable
  let cls: EffectClass = 'read-only'
  let insideWorkspace = true
  const paths: string[] = []
  const hosts: string[] = []

  // The rule tool is its own class and can never be auto-allowed.
  if (tool === RULE_TOOL) cls = 'rule-write'

  for (const part of parts) {
    const argv = words(part)
    const cmd = argv[0] ?? ''
    const targets = [...redirectTargets(part)]

    // A redirect is a write regardless of which command produced it — `echo hi >
    // out.txt` writes out.txt even though echo itself is read-only.
    if (targets.length > 0) cls = stricter(cls, 'workspace-write')

    if (cmd === 'git') {
      const sub = argv[1] ?? ''
      if (GIT_DESTRUCTIVE.has(sub) || argv.includes('--hard') || argv.includes('-fd')) cls = stricter(cls, 'destructive')
      else if (sub === 'push' || sub === 'fetch' || sub === 'pull' || sub === 'clone') cls = stricter(cls, 'network')
      else if (sub === 'config' && (argv.includes('--global') || argv.includes('--system'))) cls = stricter(cls, 'outside-workspace')
      else if (!GIT_READ.has(sub)) cls = stricter(cls, 'workspace-write')
    } else if (DESTRUCTIVE.has(cmd)) {
      cls = stricter(cls, 'destructive')
    } else if (INTERPRETERS.has(cmd)) {
      // A `-c` / `-e` payload is code this parser cannot see into. The command name is
      // known, but the effect is not, so the call counts as unparseable and stays ask:
      // `bash -c "rm -rf /"` must not auto-pass just because `bash` is a known name.
      if (argv.includes('-c') || argv.includes('-e')) opaque = true
      cls = stricter(cls, 'exec')
    } else if (NETWORK.has(cmd)) {
      if (PACKAGE_MANAGERS.has(cmd)) {
        const sub = argv[1] ?? ''
        // `npm` with no subcommand, or a resolving subcommand, is network; a local
        // runner (`npm test`, `npm run lint`) is not.
        if (sub === '' || RESOLVES_PACKAGES.has(sub)) cls = stricter(cls, 'network')
        else cls = stricter(cls, 'exec')
      } else {
        cls = stricter(cls, 'network')
      }
    } else if (WRITE_COMMANDS.has(cmd) || inPlaceWrite(part)) {
      cls = stricter(cls, 'workspace-write')
    } else if (TOOLCHAIN.has(cmd)) {
      cls = stricter(cls, 'exec')
    } else if (!READ_ONLY.has(cmd)) {
      // Unknown command: never auto-allow what cannot be parsed.
      opaque = true
      cls = stricter(cls, 'exec')
    }

    // Every non-flag argument is a potential target. Resolve it against the
    // workspace root before classifying — `cp x ../../etc/y` is not a
    // workspace write, and skipping relative arguments is the most common way
    // a sandbox escape actually happens.
    for (const raw of [...argv.slice(1), ...targets]) {
      if (raw.startsWith('-')) continue
      if (isRedirectToken(raw)) continue // already handled as a redirect target, not a file argument
      if (isStandardSink(raw)) continue // `> /dev/null` splits into two words in words()
      const p = resolvePath(resolveRelative(raw, workspaceRoot), home)
      // A secrets filename is a secrets path wherever it lives, including relative
      // to the workspace — `cat .env` must not read-only-pass.
      const base = raw.split('/').pop() ?? ''
      if (matchesSecretName(base)) {
        cls = 'secrets'
        paths.push(p)
        continue
      }
      paths.push(p)
      if (isSecretPath(p, home)) cls = 'secrets'
      else if (classifyPath(p, workspaceRoot, home) === 'outside-workspace') {
        cls = stricter(cls, 'outside-workspace')
        insideWorkspace = false
      }
    }
    for (const h of hostsIn(part)) {
      hosts.push(h)
      if (cls !== 'secrets') cls = stricter(cls, 'network')
    }
  }

  // Fingerprint = normalized AST + resolved targets (PLAN §4.5). Without the
  // resolved target, a grant for `cp a b` carries over when `b` resolves
  // somewhere else.
  const commandPart = opaque ? command.trim() : parts.map((p) => words(p).join(' ')).sort().join(' ; ')
  const fingerprint = opaque
    ? `${tool}:opaque:${command.trim()}`
    : `${tool}:${commandPart}` +
      (paths.length > 0 ? ` @ ${[...new Set(paths)].sort().join(', ')}` : '') +
      (hosts.length > 0 ? ` -> ${[...new Set(hosts)].sort().join(', ')}` : '')

  return { tool, cls, fingerprint, commandPart, parts, paths, hosts, opaque, insideWorkspace, summary: command.trim() || tool }
}

/** Class one resolved path against the workspace root. */
export function classifyPath(path: string, workspaceRoot: string, home = process.env.HOME ?? ''): EffectClass {
  if (isSecretPath(path, home)) return 'secrets'
  return path === workspaceRoot || path.startsWith(workspaceRoot + '/') ? 'workspace-write' : 'outside-workspace'
}

/** Strictest of two classes. */
function stricter(a: EffectClass, b: EffectClass): EffectClass {
  return CLASS_STRICTNESS.indexOf(b) > CLASS_STRICTNESS.indexOf(a) ? b : a
}

/**
 * Secrets deny tier. Evaluated before any allow rule, ledger entry, or hook.
 * Never upgradable.
 *
 * Prefixes are anchored at the home root: `path.includes('/.claude')` denied
 * every project's `.claude/rules/` file and the memory index, which is not a
 * secret. A prefix only counts when it is the home-rooted directory.
 */
export const SECRET_PREFIXES = [
  '/.ssh', '/.gnupg', '/.aws', '/.config/gh', '/.config/gcloud',
  '/.docker/config.json', '/.npmrc', '/.netrc', '/.git-credentials',
  '/.config/nanokvm.env', '/.dsh/secrets',
  '/Library/Application Support/Google/Chrome',
  '/AppData/Local/Google/Chrome',
  '/.config/google-chrome', '/.mozilla', '/.config/browser',
]

/** Filename patterns that are secrets wherever they live. */
export const SECRET_PATTERNS = [
  /\.env(\.|$)/, /\.(key|pem|p12|pfx|crt)$/i, /^id_(rsa|ed25519|ecdsa)/,
  /credentials/i, /secrets/i, /token/i, /apikey/i, /api[_-]?key/i,
]

/** Whether a bare file name is a secrets filename (`.env`, `token.txt`, `secrets.json`). */
export function matchesSecretName(base: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(base))
}

/** Whether a resolved absolute path belongs to the secrets deny tier. */
export function isSecretPath(path: string, home = process.env.HOME ?? ''): boolean {
  for (const prefix of SECRET_PREFIXES) {
    if (home !== '' && (path === home + prefix || path.startsWith(home + prefix + '/'))) return true
    // A root-level home (e.g. /root/.ssh) when the home is not the one passed in.
    if (path === prefix || path.startsWith(prefix + '/')) return true
  }
  return matchesSecretName(path.split('/').pop() ?? '')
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
  let abs = expanded.startsWith('/') ? expanded : `/${expanded}`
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
    abs = target
  }
  return abs
}
