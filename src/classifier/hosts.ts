import { words } from './shell-words.ts'

/**
 * Hosts named in URLs or as bare host arguments. Bare hosts (a Tailscale name,
 * `pi`, `backuphost`) have no TLD, so they must be captured too — otherwise a
 * grant for `ssh pi` can never be keyed on a host and the network tier is
 * skipped entirely.
 */
export function hostsIn(part: string): string[] {
  const out: string[] = []
  for (const m of part.matchAll(/(?:https?|ssh|git):\/\/(?:[^/@\s]+@)?([^/\s:?#]+)/g)) out.push(normalizeHost(m[1]))
  const argv = words(part)
  const cmd = argv[0] ?? ''
  if (cmd === 'scp' || cmd === 'rsync' || cmd === 'git') pushTransferSpecHost(cmd, argv, out)
  if (['ssh', 'sftp', 'nc', 'ncat', 'ping', 'dig', 'nslookup', 'mosh'].includes(cmd)) pushBareHostArgument(argv, out)
  if (['curl', 'wget', 'http', 'https', 'httpie', 'curlie'].includes(cmd)) pushFetchToolHosts(cmd, part, argv, out)
  if (cmd === 'git') pushGitRemoteHost(argv, out)
  return [...new Set(out)].filter((h) => !/^(localhost|127\.0\.0\.1|\[?::1\]?)$/.test(h)) // loopback is a local service, not the network
}

/**
 * BUG-76: the REMOTE side of a transfer is a `host:path` scp-style spec, not
 * the first word that looks like a host. The old scan took the first
 * non-flag argument, so `scp file.txt pi:/x` keyed on `file.txt` (the real
 * host was never allowlistable) and rsync/git scp-URLs were missed entirely.
 * `scp`/`rsync` accept `[user@]host:path`; `git` only `user@host:path` (a
 * bare `host:path` is a local path to git). A Windows drive (`C:\...`) is
 * not a host.
 */
function pushTransferSpecHost(cmd: string, argv: string[], out: string[]): void {
  const spec = cmd === 'git' ? /^[^@\s/]+@([^:/\s]+):/ : /^(?:[^@\s/]+@)?([^:/\s]+):/
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || /^[A-Za-z]:[\\/]/.test(a)) continue
    const host = spec.exec(a)?.[1]
    if (host === undefined || host.length < 2 || /^\d+$/.test(host)) continue
    if (/^[a-z0-9][a-z0-9._-]*$/i.test(host) && host !== 'localhost') {
      out.push(normalizeHost(host))
      break
    }
  }
}

/**
 * ssh/sftp/mosh take the host as a bare argument (`ssh pi`, `sftp user@host`);
 * they have no path operands, so a bare-word scan is correct for them.
 */
function pushBareHostArgument(argv: string[], out: string[]): void {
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

/** R1: URL-ish operands WITHOUT a scheme (`curl evil.com`, `curl -d @f 1.2.3.4:80/x`). */
function pushFetchToolHosts(cmd: string, part: string, argv: string[], out: string[]): void {
  const valueFlags = cmd === 'wget' ? WGET_VALUE_FLAGS : CURL_VALUE_FLAGS
  const args = argv.slice(1)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--')) { const eq = a.indexOf('='); if (eq !== -1 && /^--(url|proxy|connect-to|resolve)$/.test(a.slice(0, eq))) pushBare(a.slice(eq + 1), out); continue }
    if (a.startsWith('-') && a.length > 1) { if (a.length === 2 && valueFlags.includes(a[1])) i++; continue }
    pushBare(a, out)
  }
  // A fetch tool whose target could not be read as a host (`curl intranet`) is still a network call to an unknown host: never "no host, so nothing to check".
  if (out.length === 0 && !/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)/.test(part) && !args.every((a) => a.startsWith('-'))) out.push(UNRESOLVED_HOST)
}

/** The remote named by a `git` subcommand that talks to one (`push origin`, `remote add x host`). */
function pushGitRemoteHost(argv: string[], out: string[]): void {
  const sub = argv[1] ?? ''
  const pos = argv.slice(2).filter((a) => !a.startsWith('-'))
  const remote = sub === 'remote' ? (pos[0] === 'add' || pos[0] === 'set-url' ? pos[2] : undefined) : ['push', 'pull', 'fetch', 'clone', 'ls-remote'].includes(sub) ? pos[0] : undefined
  if (remote !== undefined) pushBare(remote, out)
}

/** Placeholder host for a fetch whose target is not a readable host: unlisted by construction, so it never rides an allowlist. */
export const UNRESOLVED_HOST = '(unresolved-host)'
const CURL_VALUE_FLAGS = 'AbcdeFHKmoTuwxXyYzECrPUQ'
const WGET_VALUE_FLAGS = 'OPiebUTtwlQoaDIAXBgnCkNQ'
// `[user[:pw]@]host[:port][/path]` where host is dotted letters/digits or an IPv4 address.
const BARE_HOST = /^(?:[^@/\s]+@)?((?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d+)?(?:[/?#].*)?$/i
function pushBare(arg: string, out: string[]): void {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) return // a scheme URL: already taken by the URL scan
  const h = BARE_HOST.exec(arg)?.[1]
  if (h !== undefined) out.push(normalizeHost(h))
}

/** Normalize a host to the grant key: lowercase, no port, no path, no trailing dot. */
export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
}
