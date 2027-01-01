/**
 * Route tests: the client's only window into the host.
 *
 * Run: node --import tsx --test tests/routes.spec.ts
 *
 * A client plugin runs in the browser against the module table and cannot read a
 * host service, so the host publishes /api/dsh-vibe-guard/* JSON routes. These
 * assert the two invariants that must hold through the API: the deny tier cannot
 * be lifted by a tier change, and there is no route that adds a grant.
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { VibeGuard } from '../src/guard/index.ts'
import { buildRoutes } from '../src/routes/index.ts'

const routes = buildRoutes(new VibeGuard(STRICT_TABLE))
const route = (path: string) => routes.find((r) => r.path.endsWith(path))!

const post = (path: string, body: unknown) =>
  new Request(`http://x/api/dsh-vibe-guard/${path}`, { method: 'POST', body: JSON.stringify(body) })

test('a tier change keeps secrets reviewable (ask), never a hard deny', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const r = buildRoutes(g)
  const res = await r.find((x) => x.path.endsWith('tier'))!.handle(post('tier', { tier: 'auto' }))
  const body = await res.json()
  assert.equal(body.mode, 'auto')
  assert.equal(body.classes.secrets, 'ask', 'secrets stay reviewable at every tier')
  assert.equal(body.classes['read-only'], 'auto')
})

test('invalid tier is rejected, not defaulted', async () => {
  const res = await route('tier').handle(post('tier', { tier: 'yolo' }))
  assert.equal(res.status, 400)
})

test('there is no route that adds a grant — only revoke', async () => {
  const paths = routes.map((r) => r.path)
  assert.ok(paths.some((p) => p.endsWith('revoke')))
  assert.ok(!paths.some((p) => p.endsWith('grant') || p.endsWith('allow')),
    'the agent cannot write to the ledger through the API')
})

test('revoke is a user action and reports what it removed', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.ledger.grant('bash:rm -rf build/', 's1', 'user')
  const res = await buildRoutes(g).find((r) => r.path.endsWith('revoke'))!.handle(post('revoke', { session: 's1', fingerprint: 'bash:rm -rf build/' }))
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(g.ledger.view('s1').grants.length, 0)

  const missing = await buildRoutes(g).find((r) => r.path.endsWith('revoke'))!.handle(post('revoke', {}))
  assert.equal(missing.status, 400)
})

test('state and decisions are readable per session', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const r = buildRoutes(g)
  g.ledger.grant('bash:ls', 's1', 'user')
  const state = await (await r.find((x) => x.path.endsWith('state'))!.handle(new Request('http://x/api/dsh-vibe-guard/state?session=s1'))).json()
  assert.equal(state.grants.length, 1)
  assert.equal(state.networkAllowlist.length, 0)

  const decisions = await (await r.find((x) => x.path.endsWith('decisions'))!.handle(new Request('http://x/api/dsh-vibe-guard/decisions?session=s1'))).json()
  assert.ok(Array.isArray(decisions), 'the decision log is readable per session')
})

test('the review-route route sets, reads and clears a per-session reviewer pin', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const pins = new Map<string, { provider?: string; model?: string; reasoningEffort?: string }>()
  const r = buildRoutes(g, undefined, {
    get: (s) => pins.get(s) ?? null,
    set: (s, pin) => { if (pin === null) pins.delete(s); else pins.set(s, pin) },
  })
  const rr = r.find((x) => x.path.endsWith('review-route'))!

  const set = await rr.handle(post('review-route', { session: 's1', provider: 'spare', model: 'small', reasoningEffort: 'low' }))
  assert.equal((await set.json()).pinned.provider, 'spare')
  assert.deepEqual(pins.get('s1'), { provider: 'spare', model: 'small', reasoningEffort: 'low' })

  const got = await (await rr.handle(new Request('http://x/api/dsh-vibe-guard/review-route?session=s1'))).json()
  assert.equal(got.pinned.model, 'small', 'the pin is readable per session')

  const clear = await rr.handle(post('review-route', { session: 's1' }))
  assert.equal((await clear.json()).pinned, null, 'an empty body clears the pin')
  assert.equal(pins.has('s1'), false)
})

test('the review-route route without routeControl is a no-op, not a crash', async () => {
  const res = await route('review-route').handle(post('review-route', { provider: 'spare', model: 'small' }))
  assert.equal((await res.json()).pinned, null)
})
