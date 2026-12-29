#!/usr/bin/env node
/**
 * Quick analysis of the vibe-guard telemetry DB (opt-in local logging).
 *
 * Usage:
 *   node scripts/analyze-telemetry.mjs                 # last 7 days, default DB path
 *   node scripts/analyze-telemetry.mjs --days 14
 *   node scripts/analyze-telemetry.mjs --db ~/.dsh/vibe-guard/telemetry.sqlite --json
 *   node scripts/analyze-telemetry.mjs --since 2026-12-13
 *
 * Read-only. Prints: volume, outcome/class breakdown, top fingerprints,
 * ask resolution, reviewer stats (verdict + latency), tier/rule events,
 * per-session summary, and gate latency percentiles.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
function arg(name, fallback = null) {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return fallback
  const next = args[i + 1]
  return next !== undefined && !next.startsWith('--') ? next : true
}

const dbPath = arg('db', join(homedir(), '.dsh', 'vibe-guard', 'telemetry.sqlite'))
if (!existsSync(dbPath)) {
  console.error(`No telemetry DB at ${dbPath}.\nEnable it first in the plugin config: { telemetry: { enabled: true } }`)
  process.exit(1)
}

const since = arg('since') !== null
  ? new Date(String(arg('since')) + 'T00:00:00').getTime()
  : Date.now() - Number(arg('days', 7)) * 86400_000
const asJson = arg('json') === true

const db = new DatabaseSync(dbPath, { readOnly: true })
const rows = (sql, ...params) => db.prepare(sql).all(...params)

const pct = (arr, p) => {
  if (arr.length === 0) return null
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

const overview = rows(
  `SELECT COUNT(*) n, MIN(at) firstAt, MAX(at) lastAt FROM decisions WHERE at >= ?`, since)[0]
const outcomes = rows(
  `SELECT outcome, COUNT(*) n FROM decisions WHERE at >= ? GROUP BY outcome ORDER BY n DESC`, since)
const classes = rows(
  `SELECT cls, outcome, COUNT(*) n FROM decisions WHERE at >= ? GROUP BY cls, outcome ORDER BY n DESC`, since)
const topFingerprints = rows(
  `SELECT fingerprint, cls, outcome, COUNT(*) n FROM decisions
   WHERE at >= ? AND fingerprint != '' GROUP BY fingerprint, cls, outcome
   ORDER BY n DESC LIMIT 15`, since)
const suggestedRules = rows(
  `SELECT fingerprint, MAX(command) command, cls, COUNT(*) n FROM decisions
   WHERE at >= ? AND outcome = 'auto' AND provenance = 'approval-click' AND fingerprint != ''
   GROUP BY fingerprint, cls HAVING COUNT(*) >= ? ORDER BY n DESC LIMIT 20`, since, Number(arg('min-approvals', 3)))
const askResolution = rows(
  `SELECT e.detail, COUNT(*) n FROM events e WHERE e.at >= ? AND e.kind = 'ask-outcome'
   GROUP BY e.detail ORDER BY n DESC LIMIT 20`, since)
const reviewer = rows(
  `SELECT json_extract(detail, '$.verdict') verdict, COUNT(*) n,
          AVG(json_extract(detail, '$.latencyMs')) avgMs,
          MIN(json_extract(detail, '$.latencyMs')) minMs,
          MAX(json_extract(detail, '$.latencyMs')) maxMs,
          SUM(json_extract(detail, '$.tokens.input')) tokIn,
          SUM(json_extract(detail, '$.tokens.output')) tokOut,
          SUM(json_extract(detail, '$.tokens.total')) tokTotal,
          SUM(json_extract(detail, '$.tokens.cacheRead')) tokCacheRead
   FROM events WHERE at >= ? AND kind = 'reviewer-verdict' GROUP BY verdict`, since)
const reviewerTotals = rows(
  `SELECT COUNT(*) n,
          SUM(json_extract(detail, '$.tokens.input')) tokIn,
          SUM(json_extract(detail, '$.tokens.output')) tokOut,
          SUM(json_extract(detail, '$.tokens.total')) tokTotal,
          SUM(json_extract(detail, '$.tokens.cacheRead')) tokCacheRead,
          SUM(json_extract(detail, '$.latencyMs')) totalMs
   FROM events WHERE at >= ? AND kind = 'reviewer-verdict'`, since)[0]
const events = rows(
  `SELECT kind, COUNT(*) n FROM events WHERE at >= ? GROUP BY kind ORDER BY n DESC`, since)
const tierChanges = rows(
  `SELECT at, session, detail FROM events WHERE at >= ? AND kind = 'tier-change' ORDER BY at`, since)
const ruleWrites = rows(
  `SELECT at, session, detail FROM events WHERE at >= ? AND kind = 'rule-write' ORDER BY at`, since)
const sessions = rows(
  `SELECT session, outcome, COUNT(*) n FROM decisions WHERE at >= ? GROUP BY session, outcome ORDER BY n DESC LIMIT 30`, since)
const latencies = rows(
  `SELECT latency_ms FROM decisions WHERE at >= ? AND latency_ms IS NOT NULL`, since).map((r) => r.latency_ms)
const byTool = rows(
  `SELECT tool, outcome, COUNT(*) n FROM decisions WHERE at >= ? GROUP BY tool, outcome ORDER BY n DESC LIMIT 20`, since)
const daily = rows(
  `SELECT date(at/1000, 'unixepoch', 'localtime') day, outcome, COUNT(*) n
   FROM decisions WHERE at >= ? GROUP BY day, outcome ORDER BY day`, since)

const result = {
  dbPath, since: new Date(since).toISOString(), now: new Date().toISOString(),
  overview: { total: overview.n, firstAt: overview.firstAt, lastAt: overview.lastAt },
  outcomes, classes, topFingerprints, suggestedRules, askResolution, reviewer, reviewerTotals, events,
  tierChanges, ruleWrites, sessions, byTool, daily,
  gateLatencyMs: { n: latencies.length, p50: pct(latencies, 50), p90: pct(latencies, 90), p99: pct(latencies, 99), max: Math.max(0, ...latencies) },
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2))
} else {
  const line = '─'.repeat(60)
  console.log(line)
  console.log(`vibe-guard telemetry — ${result.overview.total} decisions since ${result.since}`)
  console.log(line)
  const table = (title, arr, cols) => {
    console.log(`\n## ${title}`)
    if (arr.length === 0) { console.log('  (none)'); return }
    console.log('  ' + cols.join('\t'))
    for (const r of arr) console.log('  ' + cols.map((c) => r[c] ?? '').join('\t'))
  }
  table('Outcomes', outcomes, ['outcome', 'n'])
  table('Class × outcome', classes, ['cls', 'outcome', 'n'])
  table('Top fingerprints (repeated = trust candidates)', topFingerprints, ['fingerprint', 'cls', 'outcome', 'n'])
  table('Suggested rules (approved by click >= --min-approvals, default 3)', suggestedRules, ['command', 'cls', 'n'])
  table('Ask resolution (user clicks / plugin decisions)', askResolution, ['detail', 'n'])
  table('Reviewer verdicts', reviewer, ['verdict', 'n', 'avgMs', 'minMs', 'maxMs', 'tokIn', 'tokOut', 'tokTotal', 'tokCacheRead'])
  table('Events', events, ['kind', 'n'])
  table('By tool', byTool, ['tool', 'outcome', 'n'])
  table('Per day', daily, ['day', 'outcome', 'n'])
  table('Per session (top 30)', sessions, ['session', 'outcome', 'n'])

  console.log(`\n## Gate latency ms (n=${result.gateLatencyMs.n})`)
  console.log(`  p50 ${result.gateLatencyMs.p50}  p90 ${result.gateLatencyMs.p90}  p99 ${result.gateLatencyMs.p99}  max ${result.gateLatencyMs.max}`)

  const rt = result.reviewerTotals
  console.log(`\n## Reviewer efficiency (what auto-review COST)`)
  if (!rt || rt.n === 0) console.log('  (no reviewer calls in window)')
  else {
    const per = (x) => x === null || x === undefined ? '?' : Math.round(x / rt.n)
    console.log(`  reviews: ${rt.n}   total tokens in/out: ${rt.tokIn ?? 0}/${rt.tokOut ?? 0} (total ${rt.tokTotal ?? 0}, cache-read ${rt.tokCacheRead ?? 0})`)
    console.log(`  avg per review: ${per(rt.tokIn)} in / ${per(rt.tokOut)} out tokens, ${rt.totalMs ? Math.round(rt.totalMs / rt.n) : '?'} ms`)
    const allowed = reviewer.find((r) => r.verdict === 'allow')
    if (allowed) console.log(`  reviewer allowed ${allowed.n} of ${rt.n} — each allow saves one user prompt`)
  }

  console.log('\n## Tier changes')
  if (tierChanges.length === 0) console.log('  (none)')
  for (const t of tierChanges) console.log(`  ${new Date(t.at).toISOString()}  ${t.session}  ${t.detail}`)

  console.log('\n## Rule writes')
  if (ruleWrites.length === 0) console.log('  (none)')
  for (const r of ruleWrites) console.log(`  ${new Date(r.at).toISOString()}  ${r.session}  ${r.detail}`)
}
db.close()
