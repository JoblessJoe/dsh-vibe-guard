/**
 * Regression tests for the 2026-12-27 systematic review (BUG-76 .. BUG-80).
 *
 * Run: node --import tsx --test tests/fixes-2026-12-27.spec.ts
 *
 * Each test names the finding it closes (BUGS.md id):
 *   BUG-76  host extraction for scp/rsync/git remote specs
 *   BUG-77  manual vibe_guard_justify double-spent the reviewer cap
 *   BUG-78  TrustLedger.approvals grew without bound
 *   BUG-79  plain `gunzip` was classified read-only (it writes + deletes)
 *   BUG-80  applyTier('current') stored a dead per-session entry
 *   + GET-route cross-site fence hardening
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { classify } from '../src/classifier/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { Reflector, type ReviewInput } from '../src/reflect/index.ts'
import { justifyToolCall } from '../src/gate/index.ts'
import { TrustLedger } from '../src/ledger.ts'
import { buildRoutes } from '../src/routes/index.ts'
import { STRICT_TABLE } from '../src/policy/index.ts'
import { CALL_MAP_CAP } from '../src/consts.ts'
import { UserTextTracker } from '../src/user-text.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const resolvePath = (p: string) => p
const hosts = (cmd: string) => classify('bash', { command: cmd }, WORKSPACE, resolvePath).hosts

// --- BUG-76: the REMOTE side of a transfer is a host:path spec ---------------
test('BUG-76: scp/rsync/git remote specs yield the real host, not the first operand', () => {
  // The old bare-word scan keyed on the FIRST non-flag argument, so the source
  // file of a transfer became the "host" and the real remote was never captured.
  assert.deepEqual(hosts('scp file.txt pi:/path/x'), ['pi'], 'the source file is not the host')
  assert.deepEqual(hosts('scp -P 2222 file.txt pi:/path/x'), ['pi'], 'a port flag does not shift the scan')
  assert.deepEqual(hosts('scp ./notes.md user@backuphost:/backups/'), ['backuphost'], 'user@host:path still works')
  assert.deepEqual(hosts('rsync src/ backuphost:/dest/'), ['backuphost'], 'rsync remotes were missed entirely')
  assert.deepEqual(hosts('git clone git@github.com:x/y.git'), ['github.com'], 'git scp-style URLs were missed')
  assert.deepEqual(hosts('git remote add origin git@gitlab.com:a/b.git'), ['gitlab.com'])
  // No regression: local-only transfers and plain git subcommands stay host-less.
  assert.deepEqual(hosts('scp a.txt b.txt ./local/'), [])
  assert.deepEqual(hosts('rsync -av src/ dst/'), [])
  assert.deepEqual(hosts('git push origin main'), [], 'a remote NAME is not a host')
})

test('BUG-76: ssh/sftp bare-host forms are unchanged', () => {
  assert.deepEqual(hosts('ssh pi "uptime"'), ['pi'])
  assert.deepEqual(hosts('ssh -p 2222 user@pi "uptime"'), ['pi'])
  assert.deepEqual(hosts('sftp user@host'), ['host'])
})

test('BUG-76: an scp remote is a network class and the allowlist can gate it', () => {
  const call = classify('bash', { command: 'scp file.txt pi:/path/x' }, WORKSPACE, resolvePath)
  assert.equal(call.cls, 'network', 'a transfer to a remote host is network')
  assert.equal(call.hosts[0], 'pi', 'the grant key is the real host')
})

// --- BUG-77: one manual justify spends exactly ONE cap slot ------------------
test('BUG-77: manual vibe_guard_justify spends one cap slot per call, not two', async () => {
  const g = new VibeGuard(STRICT_TABLE, null, new UserTextTracker())
  let reviews = 0
  g.reflect = new Reflector(async (input: ReviewInput) => { reviews++; return 'ask' }, 3, 2)
  g.applyTier('auto')
  const exec = { agent: { session: { id: 's1' } }, signal: undefined }
  // Cap of 2: the first two manual justifies review, the third short-circuits.
  // The old code spent TWO slots per call (reserve + noteSuccess), so only ONE
  // review ran before the cap tripped.
  const first = await justifyToolCall(g, { command: 'rm -rf ../data', reason: 'cleanup' }, exec)
  const second = await justifyToolCall(g, { command: 'rm -rf ../other', reason: 'more' }, exec)
  const third = await justifyToolCall(g, { command: 'ls', reason: '' }, exec)
  assert.equal(reviews, 2, 'exactly cap-many reviews ran, not cap/2')
  assert.equal(first.verdict, 'refused')
  assert.equal(second.verdict, 'refused')
  assert.equal(third.verdict, 'refused', 'the tripped cap still reads as refused in the auto tier')
  assert.match(g.reflect.unavailableReason('s1') ?? '', /2-review limit/, 'the cap is named after the trip')
})

test('BUG-77: a direct Reflector.justify (no preReserved) also spends one slot', async () => {
  const r = new Reflector(async () => 'allow', 3, 1)
  const input = { scope: 's', command: 'x', cls: 'exec', reason: '', userMessages: [] } as ReviewInput
  assert.equal(await r.justify(input, 'fp'), 'allow')
  assert.equal(await r.justify(input, 'fp2'), 'ask', 'the cap tripped after ONE review, not half a review')
})

// --- BUG-78: the approvals map is capped like every other state map ----------
test('BUG-78: approval counts stop growing at CALL_MAP_CAP (oldest drops)', () => {
  const ledger = new TrustLedger()
  for (let i = 0; i < CALL_MAP_CAP * 10; i++) ledger.countApproval(`fp${i}`, 's1')
  // The oldest keys were evicted: a re-count starts over; the newest survive.
  assert.equal(ledger.countApproval('fp0', 's1'), 1, 'an evicted count starts over')
  assert.equal(ledger.countApproval(`fp${CALL_MAP_CAP * 10 - 1}`, 's1'), 2, 'the newest counts survive')
})

// --- BUG-79: a plain gunzip is a write; only -c stays read-only --------------
test('BUG-79: plain gunzip is workspace-write, gunzip -c and zcat stay read-only', () => {
  assert.equal(classify('bash', { command: 'gunzip f.gz' }, WORKSPACE, resolvePath).cls, 'workspace-write',
    'a plain gunzip deletes the archive and writes the extracted file')
  assert.equal(classify('bash', { command: 'gunzip -c f.gz' }, WORKSPACE, resolvePath).cls, 'read-only',
    'gunzip -c only prints to stdout, the source is kept')
  assert.equal(classify('bash', { command: 'zcat f.gz' }, WORKSPACE, resolvePath).cls, 'read-only',
    'zcat never writes')
})

// --- BUG-80: 'current' is the no-session sentinel, not a session key --------
test('BUG-80: applyTier("current") moves the DEFAULT and clears overrides', () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.applyTier('ask')          // default: off
  g.applyTier('auto', 'sA')   // sA override: on
  g.applyTier('ask', 'current') // the picker's "no session named" request
  assert.equal(g.currentTier(), 'ask', 'the default moved')
  assert.equal(g.currentTier('sA'), 'ask', 'the stale override is cleared, not left to shadow the default')
  assert.equal(g.view('current').mode, 'ask', 'the view agrees')
  // A real session id still moves ONLY that session.
  g.applyTier('auto', 'sB')
  assert.equal(g.currentTier(), 'ask', 'a per-session pick does not touch the default')
  assert.equal(g.currentTier('sB'), 'auto')
})

// --- hardening: the read-only GET routes fence cross-site requests too -------
test('the state and decisions GET routes refuse a cross-site request', async () => {
  const routes = buildRoutes(new VibeGuard(STRICT_TABLE))
  for (const path of ['/api/dsh-vibe-guard/state', '/api/dsh-vibe-guard/decisions']) {
    const route = routes.find((r) => r.path === path)!
    const res = await route.handle(new Request(`http://x${path}`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    }))
    assert.equal(res.status, 403, `${path}: a cross-site GET never reaches the route`)
    const ok = await route.handle(new Request(`http://x${path}`))
    assert.equal(ok.status, 200, `${path}: a same-origin/local client is unaffected`)
  }
})