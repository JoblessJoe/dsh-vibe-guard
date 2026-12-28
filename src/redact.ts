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
  [/\b([A-Za-z0-9_.-]*(?:api[_-]?key|secret|token|passw(?:or)?d|passwd|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_.-]*)(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1$2${REDACTED}`],
  // CLI flags: --token x, --password=x
  [/(--?(?:token|password|passwd|secret|api[_-]?key)(?:=|\s+))(?:"[^"]*"|'[^']*'|[^\s'";|&]+)/gi, `$1${REDACTED}`],
  // Well-known token shapes.
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // user:password@host in URLs.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:)[^\s@\/]+(@)/gi, `$1${REDACTED}$2`],
]

/** Mask credential-shaped text in one string. */
export function redactText(text: string): string {
  let out = text
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep)
  return out
}

/** Deep copy of a JSON-like value with every string masked (cycles/depth bounded). */
export function redactValue<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactText(value) as unknown as T
  if (depth > 6 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1)) as unknown as T
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redactValue(v, depth + 1)
  return out as T
}
