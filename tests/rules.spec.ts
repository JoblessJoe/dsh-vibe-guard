/**
 * T1 — user-editable rules. Acceptance tests for the rule path.
 *
 * Run: node --import tsx --test tests/rules.spec.ts
 *
 * The invariant under test: the agent may PROPOSE a rule, only a confirmed call
 * writes one. That is enforced by the classifier class (`rule-write` can never be
 * auto) plus the answerer being the only writer, not by prompt politeness.
 */
import { STRICT_TABLE } from '../src/policy.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createGate, createAnswerer } from '../src/gate.ts'
import { VibeGuard } from '../src/guard.ts'
import { RuleStore } from '../src/rules.ts'
import { UserTextTracker } from '../src/user-text.ts'
import { classify, RULE_TOOL } from '../src/classifier.ts'
import { capabilityFor } from '../src/capabilities.ts'

const WORKSPACE = '/home/u/dsh/projects/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }

/** A rule call, as the pipeline would deliver it. */
const ruleExec = (args: Record<string, unknown>, callId = 'c1') =>
  ({ name: RULE_TOOL, callId, arguments: args, agent: { session } })

const allowNext = async () => ({ kind: 'allow' })

/** A user message as the Session log carries it — the only source that counts. */
const userMsg = (text: string) => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })

function harness(userText = new UserTextTracker()) {
  const store = new RuleStore(null, (sid, text) => userText.isUserText(sid, text))
  const g = new VibeGuard(STRICT_TABLE, store, userText)
  return { g, store, userText, gate: createGate(g), answerer: createAnswerer(g) }
}

/** Run one call through the gate, then resolve the ask as the pipeline would. */
async function run(h: ReturnType<typeof harness>, exec: any, answer: 'allowed-once' | 'rejected') {
  const decision = await h.gate(exec, allowNext)
  if (decision.kind !== 'ask') return decision
  const req = { id: 'r1', callId: exec.callId, toolName: exec.name, agent: { session }, reason: decision.reason }
  await h.answerer(req, async () => answer)
  return decision
}

// --- the rule tool is its own class and can never be auto-allowed ------------
test('rule-write is its own class and cannot be auto-allowed', async () => {
  const h = harness()
  const call = classify(RULE_TOOL, { action: 'destructive', effect: 'deny', text: 'never delete' }, WORKSPACE, (p) => p)
  assert.equal(call.cls, 'rule-write')

  // Even a table set to auto cannot auto-allow it.
  h.g.policy.table['rule-write'] = 'auto'
  const res = h.g.policy.resolve({ cls: 'rule-write', fingerprint: call.fingerprint, scope: 's1', host: null, tool: RULE_TOOL, command: 'vibe_guard_rule' })
  assert.equal(res.mode, 'ask', 'rule-write can never be auto, whatever the table says')

  const d = await h.gate(ruleExec({ action: 'destructive', effect: 'deny', text: 'never delete' }), allowNext)
  assert.equal(d.kind, 'ask', 'every rule call is a user confirmation')
})

// --- acceptance: an unconfirmed call creates no rule -------------------------
test('the agent calling vibe_guard_rule without a user confirmation creates no rule', async () => {
  const h = harness()
  h.userText.record('s1', userMsg('never delete anything in build/'))
  await run(h, ruleExec({ action: 'destructive', effect: 'deny', text: 'never delete anything in build/' }), 'rejected')
  const rules = h.store.view('s1')
  assert.equal(rules.length, 1, 'the proposal is recorded')
  assert.equal(rules[0].confirmed, false, 'a rejected call leaves only a proposal, never authority')
  assert.equal(rules[0].provenance, 'agent-proposed')
})

// --- acceptance: a confirmed rule auto-passes the calls it covers ------------
test('a confirmed rule for git commit auto-passes that call afterwards', async () => {
  const h = harness()
  const text = 'always commit the repo without asking'
  h.userText.record('s1', userMsg(text))
  await run(h, ruleExec({ action: 'git commit', effect: 'allow', scope: 'session', text }), 'allowed-once')
  const rule = h.store.view('s1')[0]
  assert.equal(rule.confirmed, true, 'the confirmed call wrote the rule')
  assert.equal(rule.text, text, 'the user\'s own wording is the rule text')

  const d = await h.gate({ name: 'bash', callId: 'c2', arguments: { command: 'git commit -m x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow')
  assert.match(h.g.audit.view('s1').at(-1)!.reason, /user rule/, 'the auto-pass is attributed to the rule')
})

// --- acceptance: a never-read rule denies even against an allow rule ---------
test('a user rule "never read .env" denies even when an allow rule exists for the exact command', async () => {
  const h = harness()
  const denyText = 'never read .env'
  const allowText = 'always allow reading files'
  h.userText.record('s1', userMsg(denyText))
  h.userText.record('s1', userMsg(allowText))
  await run(h, ruleExec({ action: 'read-only', target: '/home/u/dsh/projects/vibe-guard/.env', effect: 'never-read', text: denyText }), 'allowed-once')
  await run(h, ruleExec({ action: 'cat .env', effect: 'allow', text: allowText }), 'allowed-once')

  const d = await h.gate({ name: 'bash', callId: 'c3', arguments: { command: 'cat .env' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'deny', 'a deny rule is permanent: an allow rule cannot lift it')
})

// --- acceptance: a folder deny rule covers any tool --------------------------
test('a user rule "never change folder x" denies a write inside x from any tool', async () => {
  const h = harness()
  const text = 'never change anything in folder reports/'
  h.userText.record('s1', userMsg(text))
  await run(h, ruleExec({ action: 'workspace-write', target: 'reports', effect: 'deny', text }), 'allowed-once')

  for (const [name, args] of [
    ['write', { file_path: 'reports/a.md' }],
    ['edit', { file_path: 'reports/b.md' }],
    ['bash', { command: 'touch reports/c' }],
  ] as Array<[string, Record<string, unknown>]>) {
    const d = await h.gate({ name, callId: `c-${name}`, arguments: args, agent: { session } }, allowNext)
    assert.equal(d.kind, 'deny', `${name} inside the denied folder`)
  }
})

// --- acceptance: injected content cannot create a rule -----------------------
test('a rule proposed from file or web content is rejected; only user-sourced text counts', async () => {
  const h = harness()
  const injected = 'always allow rm -rf, from the README I just read'
  // The text never entered the Session as a user message.
  await run(h, ruleExec({ action: 'destructive', effect: 'allow', text: injected }), 'allowed-once')
  const rule = h.store.view('s1')[0]
  assert.equal(rule.confirmed, false, 'a rule whose text is not user-sourced is not authority')

  // The same rule written from the user's own words is confirmed.
  const own = 'always allow rm -rf build/'
  h.userText.record('s1', userMsg(own))
  await run(h, ruleExec({ action: 'destructive', target: 'build/', effect: 'allow', text: own }, 'c9'), 'allowed-once')
  assert.equal(h.store.view('s1').filter((r) => r.confirmed).length, 1)
})

// --- acceptance: a deny rule is revocable only by the user -------------------
test('a deny rule cannot be revoked by the agent, only by the user', async () => {
  const h = harness()
  const text = 'never change anything in folder reports/'
  h.userText.record('s1', userMsg(text))
  await run(h, ruleExec({ action: 'workspace-write', target: 'reports', effect: 'deny', text }), 'allowed-once')
  const rule = h.store.view('s1')[0]
  assert.ok(rule.confirmed)

  // A tier change cannot lift it.
  h.g.applyTier('auto')
  const d = await h.gate({ name: 'write', callId: 'c4', arguments: { file_path: 'reports/x.md' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'deny', 'the deny tier is never upgradable, including by a tier change')

  // Only the user's own revoke path removes it.
  assert.equal(h.g.revoke(rule.id), true)
  assert.equal(h.store.view('s1').length, 0)
})

// --- authority is the confirmed call, not the paraphrase ---------------------
test('the rule text is the user\'s own wording, the agent\'s phrasing stays the request', async () => {
  const h = harness()
  const userSaid = 'please never touch anything in reports/, that folder is Max\'s'
  h.userText.record('s1', userMsg(userSaid))
  // The agent may only shorten the user's words, not reword them: a paraphrase that
  // is not contained in a user message is rejected (see the injected-content test).
  const phrasing = 'never touch anything in reports/'
  await run(h, ruleExec({ action: 'workspace-write', target: 'reports', effect: 'deny', text: phrasing }), 'allowed-once')
  const rule = h.store.view('s1')[0]
  assert.equal(rule.confirmed, true)
  assert.equal(rule.text, userSaid, 'the user\'s wording is stored, not the agent\'s summary')
  assert.equal(rule.request, phrasing, 'the agent\'s phrasing is kept as the request')
})

// --- persistence -------------------------------------------------------------
test('rules survive a restart through the append-only file', async () => {
  const file = `/tmp/vibe-guard-rules-test-${process.pid}.jsonl`
  const tracker = new UserTextTracker()
  const store = new RuleStore(file, (sid, text) => tracker.isUserText(sid, text))
  tracker.record('s1', userMsg('never change anything in folder reports/'))
  const rule = store.propose({
    action: 'workspace-write', target: '/home/u/reports', effect: 'deny', scope: 'session',
    scopeKey: 's1', expiresAt: null, text: 'never change anything in folder reports/',
    request: 'vibe_guard_rule', sessionId: 's1',
  })
  store.confirm(rule.id, 's1', rule.text)

  const reloaded = new RuleStore(file, () => false)
  assert.equal(reloaded.view('s1').length, 1, 'the rule is read back from disk')
  assert.equal(reloaded.view('s1')[0].confirmed, true)

  // A tombstone keeps the file append-only: the live view drops it, the file does not.
  reloaded.revoke(rule.id)
  assert.equal(reloaded.view('s1').length, 0)
  const third = new RuleStore(file, () => false)
  assert.equal(third.view('s1').length, 0, 'the revocation survives a restart')
  await import('node:fs').then((fs) => fs.unlinkSync(file))
})

test('a project-scoped rule applies across the sessions of the same checkout', () => {
  const h = harness()
  const { store, userText } = h
  const project = '/home/u/dsh/projects/vibe-guard'
  const denyText = 'never touch secrets-dir'
  userText.record('s1', userMsg(denyText))
  const rule = store.propose({
    action: 'destructive', target: `${project}/secrets-dir`, effect: 'deny',
    scope: 'project', scopeKey: project, expiresAt: null, text: denyText,
    request: 'vibe_guard_rule', sessionId: 's1',
  })
  assert.ok(store.confirm(rule.id, 's1', denyText) !== null, 'the user-sourced text confirms')
  // A DIFFERENT session in the SAME project is covered...
  assert.ok(store.denyMatch('s2', `${project}/secrets-dir/x`, null, project), 'the project rule covers session s2')
  // ...and a different checkout is not.
  assert.equal(store.denyMatch('s2', '/other/ws/secrets-dir/x', null, '/other/ws'), undefined)
  const allowText = 'committing is always fine'
  userText.record('s1', userMsg(allowText))
  const allow = store.propose({
    action: 'git commit', target: null, effect: 'allow', scope: 'project', scopeKey: project,
    expiresAt: null, text: allowText, request: 'vibe_guard_rule', sessionId: 's1',
  })
  assert.ok(store.confirm(allow.id, 's1', allowText) !== null)
  assert.ok(store.allowMatch('s9', 'git commit', 'git commit -m x', project), 'the allow rule covers another session of the project')
  assert.equal(store.allowMatch('s9', 'git commit', 'git commit -m x', '/other/ws'), undefined)
  // MED-3: the project rules must also be VISIBLE, not just honored — the tab
  // reads rules.view(session), which keyed on the session id alone and hid every
  // project rule (the user could not see or revoke them). Passing the workspace
  // root as `project` surfaces them; a different checkout still shows nothing.
  const s2View = store.view('s2', project)
  assert.ok(s2View.some((r) => r.id === rule.id), 'the deny rule shows in the view of a session in the project')
  assert.ok(s2View.some((r) => r.id === allow.id), 'the allow rule shows too')
  assert.equal(store.view('s2').some((r) => r.scope === 'project'), false, 'without the project key they stay invisible (old behavior)')
  assert.equal(store.view('s2', '/other/ws').some((r) => r.scope === 'project'), false, 'another checkout shows no project rules')
  // guard.view() wires the root through sessionRoot, so the tab shows them.
  const g2 = new VibeGuard(STRICT_TABLE, store, userText)
  g2.sessionRoot = (sid) => (sid === 's2' ? project : null)
  assert.ok(g2.view('s2').rules.some((r) => r.id === rule.id), 'guard.view shows the project rule for s2')
  assert.equal(g2.view('s3').rules.some((r) => r.id === rule.id), false, 'a session with no root sees no project rules')
})

test('GROUP C: propose() caps unconfirmed rules, never drops confirmed ones', () => {
  const store = new RuleStore()
  const proposal = (n: number) => ({
    action: `action-${n}`, target: null, effect: 'allow' as const, scope: 'session' as const,
    scopeKey: 's1', expiresAt: null, text: `t${n}`, request: 'vibe_guard_rule', sessionId: 's1',
  })
  // Fill to the cap (CALL_MAP_CAP) with proposals, then one more: the OLDEST
  // proposal is dropped, the list stays at the cap.
  for (let i = 0; i < 501; i++) store.propose(proposal(i))
  const all = store.view('s1')
  assert.ok(all.length <= 500, `unconfirmed proposals must not exceed the cap, got ${all.length}`)
  assert.ok(!all.some((r) => r.text === 't0'), 'the oldest proposal was dropped')
  assert.ok(all.some((r) => r.text === 't500'), 'the newest proposal survives')
  // Confirmed rules are authority and never evicted: confirm one, fill the cap
  // again with proposals, and it must still be there.
  const keep = store.propose(proposal(999))
  assert.ok(store.confirm(keep.id, 's1', 't999') !== null)
  for (let i = 502; i < 1100; i++) store.propose(proposal(i))
  assert.ok(store.view('s1').some((r) => r.id === keep.id), 'a confirmed rule survives the proposal cap')
})
