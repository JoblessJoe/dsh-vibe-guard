/**
 * Acceptance tests for dsh-vibe-guard v0.1.
 *
 * Run: node --import tsx --test tests/acceptance.spec.ts
 *
 * These test the policy layer only (no cordis runtime), which is exactly the
 * v0.1 scope. The five acceptance criteria:
 *   1. read-only command runs without prompting
 *   2. write outside workspace asks
 *   3. a secrets path is denied even with an allow rule
 *   4. curl to a new domain asks once then allows
 *   5. "always allow" does not cover a different parsed command
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { classify, normalizeHost } from '../src/classifier.ts'
import { Policy, DEFAULT_TABLE, STRICT_TABLE } from '../src/policy.ts'
import { TrustLedger, PRIOR_APPROVALS_TO_AUTO } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'

const WORKSPACE = '/home/jo/dsh/projects/vibe-guard'
const resolvePath = (p) => p

function harness(table = STRICT_TABLE) {
  const ledger = new TrustLedger()
  const network = new NetworkGate()
  const capabilities = new CapabilityRegistry()
  const policy = new Policy(ledger, network, capabilities, table)
  return { ledger, network, capabilities, policy }
}

/** Resolve a call the way the pre-execute listener does. */
function decide(h, tool, args, scope = 's1') {
  const call = classify(tool, args, WORKSPACE, resolvePath)
  return { call, resolution: h.policy.resolve({
    cls: call.cls,
    fingerprint: call.fingerprint,
    scope,
    host: call.hosts[0] ?? null,
    tool,
    command: call.summary,
    opaque: call.opaque,
    insideWorkspace: call.insideWorkspace,
  }) }
}

// --- 1. read-only runs without prompting --------------------------------
test('1. read-only command runs without prompting', () => {
  const h = harness()
  for (const cmd of ['ls -la', 'cat README.md', 'git status', 'grep -rn foo src', 'pwd']) {
    const { call, resolution } = decide(h, 'bash', { command: cmd })
    assert.equal(call.cls, 'read-only', `${cmd} → ${call.cls}`)
    assert.equal(resolution.mode, 'auto', `${cmd} must not prompt`)
  }
})

// --- 2. write outside workspace asks ------------------------------------
test('2. write outside the workspace asks', () => {
  const h = harness()
  const inside = decide(h, 'write', { file_path: `${WORKSPACE}/PLAN.md` })
  assert.equal(inside.call.cls, 'workspace-write')
  assert.equal(inside.resolution.mode, 'auto')

  const outside = decide(h, 'write', { file_path: '/home/jo/projects/other/x.ts' })
  assert.equal(outside.call.cls, 'outside-workspace')
  assert.equal(outside.resolution.mode, 'ask')

  // A redirect outside the workspace is a write target too.
  const redirect = decide(h, 'bash', { command: `echo hi > /home/jo/notes.txt` })
  assert.equal(redirect.call.cls, 'outside-workspace')
  assert.equal(redirect.resolution.mode, 'ask')
})

// --- 3. secrets path denied even with an allow rule ---------------------
test('3. secrets path is denied even when an allow rule exists', () => {
  const h = harness()
  const target = '/home/jo/.ssh/id_ed25519'
  const call = classify('bash', { command: `cat ${target}` }, WORKSPACE, resolvePath)
  assert.equal(call.cls, 'secrets')

  // Grant the exact fingerprint anyway — the deny tier must still win.
  h.ledger.grant(call.fingerprint, 's1', 'user')
  const resolution = h.policy.resolve({
    cls: call.cls, fingerprint: call.fingerprint, scope: 's1',
    host: null, tool: 'bash', command: call.summary,
  })
  assert.equal(resolution.mode, 'deny')
  assert.match(resolution.reason, /cannot be overridden/)

  // And a table override to auto cannot lift it either.
  const loose = harness({ ...STRICT_TABLE, secrets: 'auto' })
  const r2 = loose.policy.resolve({ cls: 'secrets', fingerprint: call.fingerprint, scope: 's1', host: null, tool: 'bash', command: call.summary })
  assert.equal(r2.mode, 'deny', 'deny tier is never upgradable, not even by the mode table')

  // A secrets filename is secrets wherever it lives, including relative to the
  // workspace — `cat .env` must not read-only-pass.
  const relative = classify('bash', { command: 'cat .env' }, WORKSPACE, resolvePath)
  assert.equal(relative.cls, 'secrets', 'relative .env inside the workspace is still a secrets path')
})

// --- 4. curl to a new domain asks once then allows ----------------------
test('4. curl to a new domain asks once, then allows for the session', () => {
  const h = harness()
  const cmd = 'curl -s https://api.example.com/v1/status'
  const first = decide(h, 'bash', { command: cmd })
  assert.equal(first.call.cls, 'network')
  assert.equal(first.call.hosts[0], 'api.example.com')
  assert.equal(first.resolution.mode, 'ask')
  assert.match(first.resolution.reason, /default-deny/)
  assert.match(first.resolution.reason, /Sanctioned alternative/)

  // Approval records the domain.
  h.network.allow('s1', 'api.example.com', 'approval')

  const second = decide(h, 'bash', { command: cmd })
  assert.equal(second.resolution.mode, 'auto', 'same domain, same session → allowed')

  // Normalization: same host, different case/port is the same grant.
  const third = decide(h, 'bash', { command: 'curl https://API.EXAMPLE.COM:443/other' })
  assert.equal(normalizeHost('API.EXAMPLE.COM:443'), 'api.example.com')
  assert.equal(third.resolution.mode, 'auto')

  // A different domain is still default-deny.
  const other = decide(h, 'bash', { command: 'curl https://evil.example.net/x' })
  assert.equal(other.resolution.mode, 'ask')

  // A different session does not inherit the grant.
  const otherSession = decide(h, 'bash', { command: cmd }, 's2')
  assert.equal(otherSession.resolution.mode, 'ask', 'allowlist is per-session')
})

// --- 5. "always allow" is scoped to the exact parsed command ------------
test('5. "always allow" does not cover a different parsed command', () => {
  const h = harness()
  // Destructive inside the workspace is auto by the sandbox rule, so the grant path
  // is tested on a target that still needs a decision.
  const approved = decide(h, 'bash', { command: 'rm -rf ../data' })
  assert.equal(approved.call.cls, 'destructive')
  assert.equal(approved.resolution.mode, 'ask')

  // User clicks "always allow" for THIS parsed command.
  h.ledger.grant(approved.call.fingerprint, 's1', 'user')
  assert.equal(decide(h, 'bash', { command: 'rm -rf ../data' }).resolution.mode, 'auto')

  // A different parsed command must still ask.
  const different = decide(h, 'bash', { command: 'rm -rf ../other' })
  assert.notEqual(different.call.fingerprint, approved.call.fingerprint)
  assert.equal(different.resolution.mode, 'ask', 'grant is the exact AST, not a glob')

  // Reordering the same words is the same AST (fingerprint is normalized),
  // but a different target is not.
  const reordered = decide(h, 'bash', { command: 'rm -rf build/ ; ls' })
  assert.notEqual(reordered.call.fingerprint, approved.call.fingerprint)

  // Prefix-match attack: `rm -rf ${x}` is opaque, never covered by a grant.
  const injected = decide(h, 'bash', { command: 'rm -rf ${x}' })
  assert.equal(injected.call.opaque, true)
  assert.equal(injected.resolution.mode, 'ask')
})

// --- compound commands --------------------------------------------------
test('compound command takes the strictest class', () => {
  const h = harness()
  const r = decide(h, 'bash', { command: 'ls && rm -rf ../data' })
  assert.equal(r.call.parts.length, 2)
  assert.equal(r.call.cls, 'destructive')
  assert.equal(r.resolution.mode, 'ask', 'the strictest half decides the whole chain')

  const safe = decide(h, 'bash', { command: 'ls | grep x' })
  assert.equal(safe.call.cls, 'read-only')
  assert.equal(safe.resolution.mode, 'auto')
})

// --- unknown commands never auto-allow ---------------------------------
test('unknown command falls back to ask', () => {
  const h = harness()
  const r = decide(h, 'bash', { command: 'somebinary --flag' })
  assert.equal(r.call.cls, 'exec')
  assert.equal(r.resolution.mode, 'ask', 'the classifier never auto-allows what it cannot parse')
})

// --- ledger is agent-unwritable ----------------------------------------
test('ledger only accepts user-sourced evidence', () => {
  const h = harness()
  const entry = { id: 'x', at: Date.now(), tool: 'bash', command: 'rm -rf build/', fingerprint: 'bash:rm -rf build/', outcome: 'auto', reason: 'r', provenance: 'class-default' }
  h.ledger.append(entry, 'prior-approvals')
  assert.equal(h.ledger.size, 0, 'prior-approvals below the threshold cannot append authority')

  for (let i = 0; i < PRIOR_APPROVALS_TO_AUTO; i++) h.ledger.countApproval(entry.fingerprint)
  h.ledger.append(entry, 'prior-approvals')
  assert.equal(h.ledger.size, 1, 'N identical prior approvals is the only downgrade path')
})

// --- capability grant is target-scoped ---------------------------------
test('capability grant re-asks on a changed target', () => {
  const h = harness()
  h.capabilities.grant('bash', { kind: 'net', target: 'api.example.com' }, 's1', 'user')
  assert.ok(h.capabilities.granted('bash', { kind: 'net', target: 'api.example.com' }, 's1'))
  assert.equal(h.capabilities.granted('bash', { kind: 'net', target: 'other.example.com' }, 's1'), undefined)
  assert.equal(h.capabilities.granted('bash', { kind: 'net', target: 'api.example.com' }, 's2'), undefined)
})
