/**
 * Secrets class. A call that touches a secrets path is classified `secrets` and
 * routed to the LLM reviewer (it is an ask, not a hard deny — BUG-54). A user deny
 * rule still wins.
 *
 * Prefixes are anchored at the home root: `path.includes('/.claude')` denied
 * every project's `.claude/rules/` file and the memory index, which is not a
 * secret. A prefix only counts when it is the home-rooted directory.
 */
export const SECRET_PREFIXES = [
  '/.ssh', '/.gnupg', '/.aws', '/.config/gh', '/.config/gcloud',
  '/.docker/config.json', '/.npmrc', '/.netrc', '/.git-credentials',
  // R10: all of ~/.dsh is the harness's own state (provider auth, profiles, the rulesheet, rules, tier, telemetry).
  '/.dsh',
  '/Library/Application Support/Google/Chrome',
  '/AppData/Local/Google/Chrome',
  '/.config/google-chrome', '/.mozilla', '/.config/browser',
  '/.kube', '/.azure', '/.pgpass', '/.config/rclone', '/.config/chromium', '/.config/BraveSoftware',
  '/etc/shadow', '/etc/gshadow', '/etc/sudoers',
]

/** Filename patterns that are secrets wherever they live. */
// Strict: unmistakable secret files. `.env.example`-style templates hold no secrets; `process.env.X` is code, not a file.
export const SECRET_PATTERNS = [
  /^(\.env(\.(?!example$|sample$|template$|dist$)[\w-]+)?|[\w-]+\.env)$/, /\.(key|pem|p12|pfx|crt)$/i, /^id_(rsa|ed25519|ecdsa)/,
  // Shell/REPL history holds pasted tokens and `export KEY=…` lines.
  /^\.(bash|zsh|sh|python|node|psql|mysql|sqlite|rediscli|lesshst)_?history$/i, /^\.(zsh|bash)_history/,
]
// Loose: a word that may equally be a grep pattern, a JSON key (`max_tokens`) or a table name. Only counts for file-shaped arguments.
const LOOSE_SECRET = [/credentials/i, /secrets/i, /token/i, /apikey/i, /api[_-]?key/i]

/** Whether a bare file name is a secrets filename (`.env`, `token.txt`, `secrets.json`). */
export function matchesSecretName(base: string, loose = true): boolean {
  if (base.endsWith('.pub')) return false // public key
  return SECRET_PATTERNS.some((re) => re.test(base)) || (loose && LOOSE_SECRET.some((re) => re.test(base)))
}

/** Whether a resolved absolute path is a secrets path (classified `secrets`, routed to the reviewer). */
export function isSecretPath(path: string, home = process.env.HOME ?? '', loose = true): boolean {
  if (path.endsWith('.pub')) return false // an SSH/GPG public key is meant to be shared; only the private half is a secret
  for (const prefix of SECRET_PREFIXES) {
    if (home !== '' && (path === home + prefix || path.startsWith(home + prefix + '/'))) return true
    // A root-level home (e.g. /root/.ssh) when the home is not the one passed in.
    if (path === prefix || path.startsWith(prefix + '/')) return true
  }
  if (/^\/proc\/[^/]+\/environ$/.test(path)) return true // a process environment holds tokens
  return matchesSecretName(path.split('/').pop() ?? '', loose)
}
