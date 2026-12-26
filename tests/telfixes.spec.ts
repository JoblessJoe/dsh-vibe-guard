/**
 * Telemetry-analysis fixes (NOTES-TELEMETRY-2026-12-26.md), issue by issue.
 * Each test pins one fix; run:
 *   node --import tsx --test tests/telfixes.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { STRICT_TABLE, Policy } from '../src/policy.ts'
import { classify, resolvePath } from '../src/classifier.ts'
import { capabilityFor } from '../src/capabilities.ts'
import { TrustLedger } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'
import { createGate, createAnswerer, classifierDenyReason, classifierHead, REVIEWER_FAILURE_HEAD } from '../src/gate.ts'
import { VibeGuard } from '../src/guard.ts'
import { UserTextTracker } from '../src/user-text.ts'
import * as reflect from '../src/reflect.ts'
const { Reflector } = reflect
import type { ReviewInput } from '../src/reflect.ts'

const WORKSPACE = '/home/u/dsh/projects/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }
const bash = (command: string, callId = 'c1') => ({ name: 'bash', callId, arguments: { command }, agent: { session } })
const plainGuard = () => new VibeGuard(STRICT_TABLE, null, new UserTextTracker())

// ---------------------------------------------------------------------------
// Pass 2 (code review): the rule tool gets the wrong agent-facing reason
// ---------------------------------------------------------------------------
test('rule-write calls are not read as "the command cannot be parsed ()"', () => {
  // classify() on vibe_guard_rule has no `command` → opaque:true. The opaque
  // floor must not fire for it: there is nothing to parse, the rule's own
  // action/target/effect arguments are the payload.
  const call = classify('vibe_guard_rule', { action: 'destructive', effect: 'allow', target: '/x', text: 'allow rm' }, WORKSPACE, resolvePath)
  assert.equal(call.cls, 'rule-write')
  assert.equal(call.opaque, true, 'the call IS opaque — that is the point')
  const policy = new Policy(new TrustLedger(), new NetworkGate(), new CapabilityRegistry(), STRICT_TABLE)
  const res = policy.resolve({
    cls: call.cls, fingerprint: call.fingerprint, scope: 's1', host: null, tool: 'vibe_guard_rule',
    command: call.summary, capability: capabilityFor(call.cls, null), path: null,
    ruleAction: '', commandPart: call.commandPart, opaque: call.opaque,
    insideWorkspace: call.insideWorkspace,
  })
  assert.equal(res.mode, 'ask', 'rule-write always asks the user')
  assert.doesNotMatch(res.reason, /cannot be parsed/, 'the ask reason is the rule-write explanation, not the opaque floor')
  assert.match(res.reason, /rule is written only by a confirmed call/i)
})

test('the reviewer-failure retry hint keys on the shared head constant', () => {
  // classifierHead produces the failure head; classifierDenyReason keys its
  // "retry once" hint on the SAME constant — rewording one side cannot kill
  // the other silently (Pass 2, 2026-12-26).
  const head = `the auto-approval classifier ${REVIEWER_FAILURE_HEAD} (the review timed out after 30s) — a reviewer failure, NOT a verdict on the command; a retry gets a fresh review`
  const deny = classifierDenyReason('auto-approval classifier', head)
  assert.match(deny, /Retry the exact call once/, 'the failure head still triggers the retry hint')
  assert.ok(head.includes(REVIEWER_FAILURE_HEAD))
  // A refusal (not a failure) keeps the no-retry tail.
  const refusal = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it: too destructive')
  assert.match(refusal, /Do not retry or work around it/)
})

test('classifierHead failure wording uses the shared constant', async () => {
  const g = plainGuard()
  g.reflect = new Reflector(async () => { throw new Error('the review timed out after 30s') })
  await g.reflect.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [] }, 'fp1')
  const head = classifierHead(g, 's1', 'fp1')
  assert.ok(head.includes(REVIEWER_FAILURE_HEAD), 'the failure head is built from the shared constant')
  assert.match(head, /timed out/)
})