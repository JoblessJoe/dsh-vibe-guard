/**
 * The editable rulesheet (2026-12-28): store sanitization, the /api route, and
 * the confirmed agent-tool write path. The built-in floor must NEVER be
 * storable — the merge re-adds it at review time (BUG-60 guard).
 *
 * Run: node --import tsx --test tests/rulesheet.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RulesheetStore, RULESHEET_MAX_LINES, RULESHEET_MAX_LINE } from '../src/rulesheet-store.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { buildRoutes } from '../src/routes/index.ts'
import { DEFAULT_TABLE } from '../src/policy/index.ts'
import { BUILTIN_RULES, mergedRulesheetFull } from '../src/reflect/index.ts'
import { createGate, createAnswerer } from '../src/gate/index.ts'

const tmpFiles: string[] = []
function tmpFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vg-rulesheet-'))
  const f = join(dir, 'rulesheet.json')
  tmpFiles.push(f)
  return f
}

// --- the store ----------------------------------------------------------------

test('save sanitizes: trims, drops blanks, dedupes; caps reject', () => {
  const f = tmpFile()
  const store = new RulesheetStore(f)
  const res = store.save({ allow: ['  first  ', 'first', '', 'second'], deny: ['no x'], environment: [] })
  assert.equal(res.ok, true)
  if (!res.ok) return
  assert.deepEqual(res.user.allow, ['first', 'second'], 'trimmed + deduped')
  // persisted + reloadable
  const reloaded = new RulesheetStore(f)
  assert.deepEqual(reloaded.view(), res.user)
  // the file is valid JSON
  assert.ok(JSON.parse(readFileSync(f, 'utf8')).allow.length === 2)
  // caps
  const long = store.save({ allow: Array.from({ length: RULESHEET_MAX_LINES + 1 }, (_, i) => `rule ${i}`) })
  assert.equal(long.ok, false)
  const longLine = store.save({ allow: ['x'.repeat(RULESHEET_MAX_LINE + 1)] })
  assert.equal(longLine.ok, false)
})

test('a save rejects the WHOLE sheet when one section is bad', () => {
  const store = new RulesheetStore(tmpFile())
  store.save({ allow: ['keep me'] })
  const res = store.save({ allow: 'not-an-array' as never })
  assert.equal(res.ok, false)
  // unchanged
  assert.deepEqual(store.view().allow, ['keep me'])
})

test('an in-memory store (null file) works without touching disk', () => {
  const store = new RulesheetStore(null)
  assert.equal(store.save({ deny: ['x'] }).ok, true)
  assert.deepEqual(store.view().deny, ['x'])
})

// --- the merge keeps the floor ------------------------------------------------

test('mergedRulesheetFull: floor always present, config beats store', () => {
  const merged = mergedRulesheetFull({ deny: ['config rule'] }, { deny: ['store rule'] })
  for (const line of BUILTIN_RULES.deny) assert.ok(merged.deny.includes(line), 'floor deny kept')
  assert.ok(merged.deny.includes('config rule'))
  assert.ok(merged.deny.includes('store rule'))
  // a duplicate of a floor line appears once
  const dup = mergedRulesheetFull({}, { deny: [BUILTIN_RULES.deny[0]] })
  assert.equal(dup.deny.filter((l) => l === BUILTIN_RULES.deny[0]).length, 1)
})

// --- the route ----------------------------------------------------------------

const post = (path: string, body: unknown) =>
  new Request(`http://x/api/dsh-vibe-guard/${path}`, { method: 'POST', body: JSON.stringify(body) })

test('rulesheet route: GET reads, POST replaces, bad body 400', async () => {
  const g = new VibeGuard(DEFAULT_TABLE, null, null, new RulesheetStore(tmpFile()))
  const routes = buildRoutes(g)
  const rs = routes.find((r) => r.path.endsWith('rulesheet'))!
  // GET: empty at first
  let res = await rs.handle(new Request('http://x/api/dsh-vibe-guard/rulesheet'))
  let body = await res.json()
  assert.equal(body.ok, true)
  assert.deepEqual(body.rulesheet, { allow: [], deny: [], environment: [] })
  // POST replaces
  res = await rs.handle(post('rulesheet', { allow: ['a'], deny: ['b'], environment: [] }))
  body = await res.json()
  assert.equal(body.ok, true)
  assert.deepEqual(body.rulesheet.allow, ['a'])
  // a bad section rejects with 400, store unchanged
  res = await rs.handle(post('rulesheet', { allow: 'nope' }))
  assert.equal(res.status, 400)
  assert.deepEqual(g.rulesheets.view().allow, ['a'])
})

test('the rulesheet route is fenced cross-site like every other', async () => {
  const g = new VibeGuard(DEFAULT_TABLE)
  const routes = buildRoutes(g)
  const rs = routes.find((r) => r.path.endsWith('rulesheet'))!
  const req = new Request('http://x/api/dsh-vibe-guard/rulesheet', {
    method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: '{}',
  })
  const res = await rs.handle(req)
  assert.equal(res.status, 403)
})

test('the view carries the stored sections; the floor is NOT in the view', () => {
  const store = new RulesheetStore(null)
  store.save({ deny: ['mine'] })
  const g = new VibeGuard(DEFAULT_TABLE, null, null, store)
  const view = g.view('current')
  assert.deepEqual(view.rulesheet.deny, ['mine'])
  assert.ok(!view.rulesheet.deny.some((l) => l === BUILTIN_RULES.deny[0]), 'floor never stored/shown as user line')
})

// --- the confirmed agent-tool path --------------------------------------------

function gateHarness(store: RulesheetStore) {
  const g = new VibeGuard(DEFAULT_TABLE, null, null, store)
  const gate = createGate(g)
  const answerer = createAnswerer(g)
  const run = async (args: Record<string, unknown>, callId: string, decide: string) => {
    const exec = {
      name: 'vibe_guard_rulesheet',
      arguments: args,
      callId,
      agent: { session: { id: 's1', header: { cwd: '/home/u/dsh' } } },
    }
    // The gate RETURNS the decision; next() is the pipeline default (allow).
    const decision = await gate(exec as any, async () => ({ kind: 'allow' as const }))
    assert.equal(decision.kind, 'ask', 'a rulesheet write always asks')
    const outcome = await answerer(
      { callId, toolName: 'vibe_guard_rulesheet', reason: 'rule change', agent: { session: { id: 's1' } } },
      async () => decide,
    )
    return outcome
  }
  return { g, run }
}

test('a confirmed rulesheet call writes the store; a rejected one does not', async () => {
  const store = new RulesheetStore(tmpFile())
  const { g, run } = gateHarness(store)
  // rejected: proposal recorded at ask time, dropped on refusal
  await run({ allow: ['x'], deny: [], environment: [] }, 'c1', 'rejected')
  assert.deepEqual(store.view().allow, [])
  assert.equal(g.rulesheetProposalsByCall.size, 0)
  // approved: the confirmed call writes through the store
  await run({ allow: ['never force-push'], deny: [], environment: ['fact'] }, 'c2', 'allowed-once')
  assert.deepEqual(store.view(), { allow: ['never force-push'], deny: [], environment: ['fact'] })
  assert.equal(g.rulesheetProposalsByCall.size, 0)
})

test('a rulesheet proposal is never auto-decided at the auto tier', async () => {
  const store = new RulesheetStore(tmpFile())
  const { g, run } = gateHarness(store)
  g.applyTier('auto')
  // The answerer must delegate to the terminal answerer (a user flow), even at
  // the auto tier: rule-write is NEVER_REVIEWABLE.
  let reachedTerminal = false
  const exec = {
    name: 'vibe_guard_rulesheet',
    arguments: { allow: [], deny: [], environment: [] },
    callId: 'c3',
    agent: { session: { id: 's1', header: { cwd: '/home/u/dsh' } } },
  }
  const gate = createGate(g)
  await gate(exec as any, async () => ({ kind: 'allow' }))
  const answerer = createAnswerer(g)
  const outcome = await answerer(
    { callId: 'c3', toolName: 'vibe_guard_rulesheet', reason: 'x', agent: { session: { id: 's1' } } },
    async () => { reachedTerminal = true; return 'rejected' },
  )
  assert.equal(reachedTerminal, true, 'a rulesheet write reaches the user even at the auto tier')
  assert.equal(outcome, 'rejected')
})