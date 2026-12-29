/**
 * Secret redaction for everything the plugin PERSISTS (telemetry rows, trajectory
 * records in the session log, which forks and exports carry). Commands and the
 * reviewer prompt can contain tokens the user typed or the agent assembled
 * (`curl -H "Authorization: Bearer …"`, `export API_KEY=…`). The decision path
 * always sees the original text; only the stored copy is masked.
 *
 * Heuristic, not a guarantee: it catches the common shapes. A secret in a free-form
 * position stays visible, which is why telemetry also has an opt-out.
 *
 * @module dsh-vibe-guard/redact
 */

export const REDACTED = '[REDACTED]'

const PATTERNS: Array<[RegExp, string]> = [
  // Authorization / cookie headers and bearer tokens.
  [/(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*[^\s'"]+/gi, `$1${REDACTED}`],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/(cookie\s*:\s*)[^'"\n]+/gi, `$1${REDACTED}`],
  // NAME=value where NAME looks like a credential.
  // Name runs are bounded ({0,32}): an unbounded `[..]*` prefix rescans a long identifier from every start (quadratic, R5).
  [/\b([A-Za-z0-9_.-]{0,32}(?:api[_-]?key|secret|token|passw(?:or)?d|passwd|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_.-]{0,32})(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1$2${REDACTED}`],
  // DB_PASS=…, PASSPHRASE=… — "pass" only as a whole name part, so `bypass=1` stays.
  [/\b((?:[A-Za-z0-9]{1,32}[_.-]){0,4}pass(?:phrase)?(?:[_.-][A-Za-z0-9]{1,32}){0,4})(\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1$2${REDACTED}`],
  // "my password is x", "the api key is x".
  [/\b(passw(?:or)?d|passphrase|secret|api[ _-]?key|token)(\s+is\s+)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1$2${REDACTED}`],
  // curl -u/--user user:pass, sshpass -p x, openssl -k x / -pass pass:x, mysql -uroot -pPASS.
  [/(\bcurl\b[^|;&\n]{0,2000}?\s(?:-u|--user)(?:=|\s+))(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  [/(\bsshpass\b[^|;&\n]{0,200}?\s-p\s*)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  [/(\bopenssl\b[^|;&\n]{0,500}?\s(?:-k|-pass\s+pass:|-passin\s+pass:|-passout\s+pass:)\s*)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  [/(\bmysql(?:dump|admin)?\b[^|;&\n]{0,500}?\s-p)(?!\s)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  // `echo SECRET | docker login --password-stdin`: the secret sits on the previous pipe stage.
  [/\b((?:echo|printf)\s+(?:-n\s+)?)(?:"[^"]*"|'[^']*'|[^\s|]+)(\s*\|\s*[^|;&\n]{0,200}?--password-stdin)/gi, `$1${REDACTED}$2`],
  // CLI flags: --token x, --password=x
  [/(--?(?:token|password|passwd|secret|api[_-]?key)(?:=|\s+))(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  // Well-known token shapes.
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, REDACTED],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // user:password@host in URLs.
  [/(\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:@\/]+:)[^\s@\/]+(@)/gi, `$1${REDACTED}$2`],
]

/**
 * Longest text the redactor will scan. Stored copies of a longer string keep the first
 * MAX_REDACT_CHARS and a "truncated" marker (R5: a 160 KB command froze the event loop;
 * every sink — telemetry, trajectory, routes — goes through here, so the cap lives here).
 */
export const MAX_REDACT_CHARS = 16_384

/** Mask credential-shaped text in one string. */
export function redactText(text: string): string {
  let out = text.length > MAX_REDACT_CHARS ? text.slice(0, MAX_REDACT_CHARS) : text
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep)
  return text.length > MAX_REDACT_CHARS ? `${out}…[truncated ${text.length - MAX_REDACT_CHARS} chars]` : out
}

/** Deep copy of a JSON-like value with every string masked (cycles/depth bounded). */
export function redactValue<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactText(value) as unknown as T
  if (value === null || typeof value !== 'object') return value
  // Too deep to walk: drop the subtree rather than store it unmasked (R11).
  if (depth > 6) return '[REDACTED: nested too deep]' as unknown as T
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1)) as unknown as T
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redactValue(v, depth + 1)
  return out as T
}
