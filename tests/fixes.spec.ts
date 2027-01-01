/**
 * Regression tests for the 2026-11-30 review findings.
 *
 * Run: node --import tsx --test tests/fixes.spec.ts
 *
 * Each test names the finding it closes (BUGS.md id). These are the behaviours the
 * original suite did not cover: relative paths, in-place writes, secrets anchoring,
 * host-less network targets, capability grants honouring their own capability, the
 * deny-tier semantics, and the tier route actually moving the two real knobs.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { classify, isSecretPath, normalizeHost, resolvePath as realResolve, splitCommand } from '../src/classifier/index.ts'
import { capabilityFor } from '../src/capabilities.ts'
import { Policy, DEFAULT_TABLE, STRICT_TABLE, isFetchOnly } from '../src/policy/index.ts'
import { Audit } from '../src/audit.ts'
import { TrustLedger } from '../src/ledger.ts'
import { NetworkGate } from '../src/network.ts'
import { CapabilityRegistry } from '../src/capabilities.ts'
import { VibeGuard, statusScope } from '../src/guard/index.ts'
import { createGate, createAnswerer } from '../src/gate/index.ts'
import { buildRoutes } from '../src/routes/index.ts'
import { resolve as pathResolve } from 'node:path'
import { mkdirSync, symlinkSync, unlinkSync, rmdirSync, existsSync } from 'node:fs'
const resolveRelativeForTest = (root: string, raw: string) => pathResolve(root, raw)
const realResolveForTest = (p: string) => realResolve(p)
const WORKSPACE = '/home/u/work/vibe-guard'
const HOME = '/home/u'
const resolvePath = (p: string) => p

function harness(table = STRICT_TABLE) {
  const ledger = new TrustLedger()
  const network = new NetworkGate()
  const capabilities = new CapabilityRegistry()
  const policy = new Policy(ledger, network, capabilities, table)
  return { ledger, network, capabilities, policy }
}

function decide(h: ReturnType<typeof harness>, tool: string, args: unknown, scope = 's1') {
  const call = classify(tool, args, WORKSPACE, resolvePath)
  return { call, resolution: h.policy.resolve({
    cls: call.cls,
    fingerprint: call.fingerprint,
    scope,
    host: call.hosts[0] ?? null,
    tool,
    command: call.summary,
    capability: capabilityFor(call.cls, call.paths[0] ?? call.hosts[0] ?? null),
    opaque: call.opaque,
    insideWorkspace: call.insideWorkspace,
  }) }
}

// --- BUG-4: relative arguments must resolve against the workspace root -----
test('BUG-4: a relative target outside the workspace is outside-workspace, not auto', () => {
  const h = harness()
  const escape = decide(h, 'bash', { command: 'cp x ../../etc/y' })
  assert.equal(escape.call.cls, 'outside-workspace', 'cp x ../../etc/y escapes the workspace')
  assert.equal(escape.resolution.mode, 'ask')

  // A relative target inside the workspace is still a workspace write.
  const inside = decide(h, 'bash', { command: 'cp x build/y' })
  assert.equal(inside.call.cls, 'workspace-write')
  assert.equal(inside.resolution.mode, 'auto')
})

// --- BUG-5: relative redirects and in-place writers are writes -------------
test('BUG-5: relative redirect and in-place edits are writes, not read-only', () => {
  const h = harness()
  const redirect = decide(h, 'bash', { command: 'echo hi > out.txt' })
  assert.equal(redirect.call.cls, 'workspace-write', 'a relative redirect is a write target')

  const inPlace = decide(h, 'bash', { command: 'sed -i s/a/b/ f.txt' })
  assert.equal(inPlace.call.cls, 'workspace-write', 'sed -i rewrites the file it reads')

  const inPlaceOutside = decide(h, 'bash', { command: 'sed -i s/a/b/ ../../etc/hosts' })
  assert.equal(inPlaceOutside.call.cls, 'outside-workspace')
})

// --- BUG-28: standard sinks and descriptor dupes are not file writes -------
test('BUG-28: a read-only command with 2>/dev/null stays read-only', () => {
  const h = harness()

  const grep = decide(h, 'bash', { command: 'grep -rn x src 2>/dev/null' })
  assert.equal(grep.call.cls, 'read-only', 'the null device is not a write target')
  assert.equal(grep.resolution.mode, 'auto')
  assert.ok(!grep.call.paths.some(p => p.endsWith('/dev/null') || p.includes('2>')), 'no null-device target recorded as a write path')

  const dup = decide(h, 'bash', { command: 'ls -1 > /dev/null 2>&1' })
  assert.equal(dup.call.cls, 'read-only', '>&1 duplicates a descriptor, it does not open a file')

  // A real redirect is still a write, sink or no sink.
  const real = decide(h, 'bash', { command: 'grep -rn x src > hits.txt' })
  assert.equal(real.call.cls, 'workspace-write')

  // A file actually named null inside the workspace is a write, not a sink.
  const fake = decide(h, 'bash', { command: 'cat x > null' })
  assert.equal(fake.call.cls, 'workspace-write')
})

// --- BUG-6: secrets prefixes are anchored at the home root -----------------
test('BUG-6: a project .claude rulesheet is not a secrets path', () => {
  const h = harness()
  const rules = decide(h, 'read', { file_path: '/home/u/projects/myapp/.claude/rules/backend.md' })
  assert.equal(rules.call.cls, 'read-only', 'a project rulesheet is readable, not denied')

  const memory = decide(h, 'read', { file_path: `${HOME}/.claude/projects/-home-jo/memory/MEMORY.md` })
  assert.equal(memory.call.cls, 'read-only', 'the memory index is readable, not denied')

  // The real secrets paths still deny.
  const ssh = decide(h, 'bash', { command: `cat ${HOME}/.ssh/id_ed25519` })
  assert.equal(ssh.call.cls, 'secrets')
  assert.ok(isSecretPath(`${HOME}/.ssh/config`, HOME))
  assert.ok(!isSecretPath('/home/u/projects/myapp/.claude/rules/backend.md', HOME))
})

// --- BUG-7: secrets filename patterns are not end-anchored -----------------
test('BUG-7: token.txt and secrets.json are secrets wherever they live', () => {
  const h = harness()
  for (const cmd of ['cat token.txt', 'cat secrets.json', 'cat api_key.yaml', 'cat .aws/credentials.bak']) {
    const r = decide(h, 'bash', { command: cmd })
    assert.equal(r.call.cls, 'secrets', `${cmd} must be denied`)
  }
  // A normal file with those words in a directory name is not a secrets filename.
  const normal = decide(h, 'bash', { command: 'cat notes/summary.txt' })
  assert.equal(normal.call.cls, 'read-only')
})

// --- BUG-8: bare hosts are captured, so `ssh pi` can be trusted -----------
test('BUG-8: ssh to a bare host records a host and can be granted per host', () => {
  const h = harness()
  const first = decide(h, 'bash', { command: 'ssh pi "uptime"' })
  assert.equal(first.call.cls, 'network')
  assert.equal(first.call.hosts[0], 'pi', 'a Tailscale-style bare host is a grant key')
  assert.equal(first.resolution.mode, 'ask')

  h.network.allow('s1', 'pi', 'approval')
  const second = decide(h, 'bash', { command: 'ssh pi "systemctl restart app"' })
  assert.equal(second.resolution.mode, 'auto', 'same host, same session → no prompt')

  // A different host still asks.
  assert.equal(decide(h, 'bash', { command: 'ssh backuphost "uptime"' }).resolution.mode, 'ask')

  // user@host and flags do not break the host key.
  const u = classify('bash', { command: 'ssh -p 2222 user@pi "uptime"' }, WORKSPACE, resolvePath)
  assert.equal(u.hosts[0], 'pi')
})

// --- BUG-9: a capability grant is checked against the capability needed ----
test('BUG-9: a tool-wide read grant does not auto-allow a destructive call', () => {
  const h = harness()
  h.capabilities.grant('bash', { kind: 'read', target: null }, 's1', 'user')
  const r = decide(h, 'bash', { command: 'rm -rf ../data' })
  assert.equal(r.call.cls, 'destructive')
  assert.equal(r.resolution.mode, 'ask', 'a read grant is not a blanket allow')

  // The matching capability grant does auto-allow — same kind AND same target.
  const needed = capabilityFor('destructive', resolveRelativeForTest('/home/u/work/vibe-guard', '../data'))
  h.capabilities.grant('bash', needed, 's1', 'user')
  assert.equal(decide(h, 'bash', { command: 'rm -rf ../data' }).resolution.mode, 'auto')
})

// --- BUG-10: an ask records a pending request, never a grant ---------------
test('BUG-10: the gate records a pending request, not a grant, before any decision', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  // The record path is the `ask` tier (Vibe Guard off): the gate stands down, so
  // the pending request is recorded directly — the answerer closes it on the
  // user's decision. That is what this test exercises.
  g.applyTier('ask')
  const session = { id: 's1', header: { cwd: WORKSPACE } }
  g.capabilities.request('bash', { kind: 'exec' } as any, 's1', 'c1')
  assert.equal(g.capabilities.view('s1').grants.length, 0, 'no authority before a user decision')
  assert.equal(g.capabilities.view('s1').pending.length, 1, 'the open question is what the UI shows')

  const answerer = createAnswerer(g)
  await answerer({ id: 'r1', callId: 'c1', toolName: 'bash', reason: 'ask', agent: { session } }, async () => 'allowed-once')
  assert.equal(g.capabilities.view('s1').pending.length, 0, 'the request is closed once decided')
})

test('the deny tier is gone: it is rejected by the route', async () => {
  const res = await buildRoutes(new VibeGuard(STRICT_TABLE)).find((r) => r.path.endsWith('tier'))!.handle(
    new Request('http://x/api/dsh-vibe-guard/tier', { method: 'POST', body: JSON.stringify({ tier: 'deny' }) }))
  assert.equal(res.status, 400)
})

// --- tier semantics: two tiers, secrets never lifted -----------------------
test('the ask tier (guard off) still keeps the secrets review and rule-write ask', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  // The `deny` tier is gone (the route rejects it); the tiers are auto and ask.
  // `ask` = Vibe Guard off: the host's own rules decide, except the two things
  // that are never lifted — the secrets review and rule-write.
  const view = g.applyTier('ask')
  assert.equal(view.mode, 'ask')
  assert.equal(view.classes['read-only'], 'auto', 'ls must still run')
  assert.equal(view.classes.secrets, 'ask', 'secrets stay reviewable even with the guard off')
  assert.equal(view.classes['rule-write'], 'ask', 'a rule is still written only by a confirmed call')
  const autoView = g.applyTier('auto')
  assert.equal(autoView.classes.secrets, 'ask', 'secrets are reviewable at every tier')

  const gate = createGate(g)
  const d = await gate({ name: 'bash', callId: 'c1', arguments: { command: 'ls -la' }, agent: { session: { id: 's1', header: { cwd: WORKSPACE } } } }, async () => ({ kind: 'allow' }))
  assert.equal(d.kind, 'allow')
  // We switched back to `auto` above, so a would-ask call is blocked in the guard's
  // own voice (BUG-53), not sent to an answerer the auto tier never consults.
  const d2 = await gate({ name: 'bash', callId: 'c2', arguments: { command: 'rm -rf ../data' }, agent: { session: { id: 's1', header: { cwd: WORKSPACE } } } }, async () => ({ kind: 'allow' }))
  assert.equal(d2.kind, 'deny', 'the auto tier never prompts; destructive outside the workspace is blocked in the guard voice')
  assert.match(String(d2.reason), /Blocked by Vibe Guard/, 'the decider is named, not the user')
})

// --- BUG-2: the tier route moves the two real knobs ------------------------
test('BUG-2: POST /tier calls the knob mover, not just the class table', async () => {
  const g = new VibeGuard(STRICT_TABLE)
  const calls: Array<[string, string]> = []
  const routes = buildRoutes(g, (session, tier) => calls.push([session, tier]))
  const res = await routes.find((r) => r.path.endsWith('tier'))!.handle(
    new Request('http://x/api/dsh-vibe-guard/tier', { method: 'POST', body: JSON.stringify({ session: 's1', tier: 'auto' }) }),
  )
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.deepEqual(calls, [['s1', 'auto']], 'the session approval policy is moved by the route')
})

// --- BUG-12: the bash fingerprint carries the resolved target --------------
test('BUG-12: the fingerprint includes the resolved target and host', () => {
  const h = harness()
  const a = decide(h, 'bash', { command: 'cp a build/b' })
  const b = decide(h, 'bash', { command: 'cp a ../../etc/b' })
  assert.match(a.call.fingerprint, /@ /, 'the resolved target is part of the grant key')
  assert.notEqual(a.call.fingerprint, b.call.fingerprint)

  const net = decide(h, 'bash', { command: 'curl https://api.example.com/x' })
  assert.match(net.call.fingerprint, /-> api\.example\.com/)
})

// --- BUG-16: the ledger is capped ------------------------------------------
test('BUG-16: the ledger is capped so a long-lived process cannot grow without bound', () => {
  const ledger = new TrustLedger()
  for (let i = 0; i < 1200; i++) {
    ledger.append({ id: String(i), at: i, tool: 'bash', command: 'x', fingerprint: 'f', outcome: 'auto', reason: 'r', provenance: 'class-default' }, 'class-default')
  }
  assert.equal(ledger.size, 1000)
})

// --- BUG-25: the deny list shown to the client is paths --------------------
test('BUG-25: view.denyList is the secrets path list, not the word "secrets"', () => {
  const view = new VibeGuard(STRICT_TABLE).view('s1')
  assert.ok(view.denyList.includes('/.ssh'), 'the tab section titled "Secrets deny-list" shows paths')
})

// --- client half: the store face the tab and picker use --------------------
test('BUG-1: the store exposes getSnapshot, which is what the picker reads', async (t) => {
  // The harness checkout is a local dev convenience, not a package dependency:
  // skip cleanly when it is not present instead of failing the suite elsewhere.
  const storeMod = (process.env.DSH_SRC ?? '/nonexistent') + '/packages/client/store/lib/index.js'
  if (!existsSync(storeMod)) { t.skip('dsh client-store checkout not present on this machine'); return }
  const { createSnapshotStore } = await import(storeMod)
  const store = createSnapshotStore<{ view: unknown; error: string | null }>({ view: null, error: null })
  assert.equal(typeof store.getSnapshot, 'function')
  assert.equal(store.getSnapshot().view, null)
  store.set({ view: { mode: 'ask' }, error: null })
  assert.deepEqual(store.getSnapshot().view, { mode: 'ask' })
})

// --- normalizeHost unchanged for URLs --------------------------------------
test('normalizeHost still normalizes URL hosts', () => {
  assert.equal(normalizeHost('API.EXAMPLE.COM:443'), 'api.example.com')
  assert.equal(normalizeHost('pi'), 'pi')
})

// --- BUG-17: git config writes ~/.gitconfig, it is not read-only -----------
test('BUG-17: git config writes — global config is outside the workspace', () => {
  const h = harness()
  const local = decide(h, 'bash', { command: 'git config user.email user@example.com' })
  assert.notEqual(local.call.cls, 'read-only', 'git config writes .git/config')
  assert.equal(local.call.cls, 'workspace-write', 'a repo-local config write is a workspace write')

  const global = decide(h, 'bash', { command: 'git config --global user.email user@example.com' })
  assert.equal(global.call.cls, 'outside-workspace', '~/.gitconfig is outside the workspace')
  assert.equal(global.resolution.mode, 'ask')
})

// --- BUG-30: exec must not be stricter than the sandbox -------------------

test('BUG-30: a parsed command that crosses no boundary runs without a prompt', () => {
  const h = harness()
  const test = decide(h, 'bash', { command: 'npm test' })
  assert.equal(test.call.cls, 'exec', 'a build runner is still exec — it runs project code')
  assert.equal(test.call.opaque, false, 'the command is parsed')
  assert.equal(test.resolution.mode, 'auto', 'the sandbox already covers a parsed in-workspace command')

  // The same runner with a variable or a shell payload is not parsed → still ask.
  const variable = decide(h, 'bash', { command: 'npm run $TARGET' })
  assert.equal(variable.call.opaque, true, 'an unquoted variable is not parseable')
  assert.equal(variable.resolution.mode, 'ask')

  const payload = decide(h, 'bash', { command: 'bash -c "rm -rf /"' })
  assert.equal(payload.call.opaque, true, 'a -c payload is code the classifier cannot see into')
  assert.equal(payload.resolution.mode, 'ask')

  // A package manager is only network when it resolves a package.
  const install = decide(h, 'bash', { command: 'npm install left-pad' })
  assert.equal(install.call.cls, 'network', 'npm install reaches the registry')
  assert.equal(install.resolution.mode, 'ask')

  // A boundary crossing still asks, whatever the runner is.
  const outside = decide(h, 'bash', { command: 'npm run build /etc/x' })
  assert.equal(outside.call.cls, 'outside-workspace')
  assert.equal(outside.resolution.mode, 'ask')

  // A user-set exec mode always wins over the relaxation.
  const strict = harness({ ...STRICT_TABLE, exec: 'deny' })
  const strictRes = strict.policy.resolve({
    cls: 'exec', fingerprint: 'x', scope: 's1', host: null, tool: 'bash', command: 'npm test',
    opaque: false,
  })
  assert.equal(strictRes.mode, 'ask', 'an explicit deny becomes an escalation, not a silent block')
  assert.ok(strictRes.hint !== undefined, 'the agent is told to escalate to the user')
})
// --- BUG-34: destructive is scoped by where it lands, deny is an escalation --
test('BUG-34: rm inside the workspace runs, rm outside it escalates', () => {
  const h = harness()
  const inside = decide(h, 'bash', { command: 'rm -rf build/' })
  assert.equal(inside.call.insideWorkspace, true)
  assert.equal(inside.resolution.mode, 'auto', 'the sandbox already covers a workspace delete')

  const outside = decide(h, 'bash', { command: 'rm -rf ../data' })
  assert.equal(outside.call.insideWorkspace, false)
  assert.equal(outside.resolution.mode, 'ask', 'a delete outside the workspace needs the user')
  assert.ok(outside.resolution.hint !== undefined, 'the agent is told to escalate, not work around it')

  // A class the user set to deny is an escalation, not a silent block.
  const strict = harness({ ...STRICT_TABLE, destructive: 'deny' })
  const r = strict.policy.resolve({
    cls: 'destructive', fingerprint: 'x', scope: 's1', host: null, tool: 'bash', command: 'rm -rf ../data',
    insideWorkspace: false,
  })
  assert.equal(r.mode, 'ask', 'the user can still approve this one call')
  assert.ok(String(r.hint).includes('escalate'), 'the hint names the escalation path')

  // Secrets are reviewable (ask), not a hard deny — the reviewer decides.
  const secrets = harness()
  const s = secrets.policy.resolve({
    cls: 'secrets', fingerprint: 'y', scope: 's1', host: null, tool: 'read', command: 'cat ~/.ssh/id_ed25519',
    path: '/home/u/.ssh/id_ed25519',
  })
  assert.equal(s.mode, 'ask', 'secrets are reviewable, not hard-blocked')
  assert.ok(String(s.hint).includes('Do not retry another way'), 'the hint closes the workaround path')
})
test('BUG-31: an unparseable command cannot auto-pass on a harmless class', () => {
  const h = harness()
  const echo = decide(h, 'bash', { command: 'echo $HOME' })
  assert.equal(echo.call.cls, 'read-only', 'echo is a known read-only binary')
  assert.equal(echo.call.opaque, true, 'the value depends on an expansion the parser cannot read')
  assert.equal(echo.resolution.mode, 'ask', 'the docs promise: never auto-allow what cannot be parsed')

  // A single-quoted dollar is a literal, not an expansion — that is parseable.
  const literal = decide(h, 'bash', { command: "grep '$x' src/a.ts" })
  assert.equal(literal.call.opaque, false, "a single-quoted $ is text, not an expansion")
  assert.equal(literal.resolution.mode, 'auto')

  // User-sourced authority still covers an unparseable call: the user approved that
  // exact string, so the grant is keyed on the exact parsed fingerprint.
  h.ledger.grant(echo.call.fingerprint, 's1', 'user')
  assert.equal(h.policy.resolve({
    cls: echo.call.cls, fingerprint: echo.call.fingerprint, scope: 's1', host: null, tool: 'bash',
    command: 'echo $HOME', opaque: true,
  }).mode, 'auto', 'a user grant is authority for the exact parsed string')
})

// --- BUG-32: the status tool read the wrong scope, so the decision log looked empty ---
test('BUG-32: the status tool defaults to the Session it is running in', () => {
  assert.equal(statusScope({}, { agent: { session: { id: 's1' } } }), 's1',
    'the audit is keyed by the real Session id, not the literal "current"')
  assert.equal(statusScope({ session: 'other' }, { agent: { session: { id: 's1' } } }), 'other',
    'an explicit session argument still wins')
  assert.equal(statusScope({}, undefined), 'current', 'no execution context falls back to current')
})

// --- BUG-33: a separator inside quotes is text, not a subcommand -----------
test('BUG-33: a quoted pipe does not split the command', () => {
  const h = harness()
  const grep = decide(h, 'bash', { command: 'grep -E "^(not ok|# tests|# pass|# fail)" out.txt' })
  assert.equal(grep.call.parts.length, 1, 'the pipe is inside the pattern, not a pipeline')
  assert.equal(grep.call.cls, 'read-only', 'this is an ordinary read')
  assert.equal(grep.resolution.mode, 'auto', 'a quoted pattern must not cause a prompt')

  // A real pipeline still splits, and `2>&1` is a descriptor dupe, not a separator.
  assert.equal(splitCommand('ls | wc -l').parts.length, 2)
  assert.equal(splitCommand('grep x file 2>&1 | head').parts.length, 2, '2>&1 stays inside its subcommand')
  assert.equal(splitCommand('ls && rm -rf build/').parts.length, 2, '&& is a real separator')
})

// --- BUG-29: the gate must follow a symlink, not resolve it textually -------
test('BUG-29: a symlinked path resolves to its target, so a symlink into ~/.ssh is secrets', () => {
  const dir = `/tmp/vibe-guard-symlink-${process.pid}`
  const link = `${dir}/key`
  mkdirSync(dir, { recursive: true })
  try {
    symlinkSync('/home/u/.ssh/id_ed25519', link)
    assert.equal(realResolve(link), '/home/u/.ssh/id_ed25519', 'the symlink is followed, not returned as-is')
    const h = harness()
    const call = classify('read', { file_path: link }, WORKSPACE, realResolve)
    assert.equal(call.cls, 'secrets', 'a workspace symlink pointing at a secrets path is reviewable')
    assert.equal(h.policy.resolve({
      cls: call.cls, fingerprint: call.fingerprint, scope: 's1', host: null, tool: 'read',
      command: call.summary, capability: capabilityFor(call.cls, call.paths[0] ?? null),
    }).mode, 'ask')
  } finally {
    try { unlinkSync(link) } catch { /* nothing to clean */ }
    try { rmdirSync(dir) } catch { /* nothing to clean */ }
  }
})

test('public keys are not secrets: ~/.ssh/id_ed25519.pub is readable, the private key is still denied', () => {
  assert.equal(isSecretPath('/home/u/.ssh/id_ed25519.pub', '/home/u'), false)
  assert.equal(isSecretPath('/home/u/.ssh/id_ed25519', '/home/u'), true)
})

test('cat of a public key is not a secrets-class call', () => {
  const c = classify('bash', { command: 'cat ~/.ssh/id_ed25519.pub' }, '/tmp/ws', (p) => realResolve(p, '/home/u'))
  assert.notEqual(c.cls, 'secrets')
})

// --- 2026-12-13 cleanup pass -----------------------------------------------

test('ssh/scp/clone to an unlisted host asks in the steer posture — only plain fetches auto-pass', () => {
  const h = harness(DEFAULT_TABLE)
  const ssh = decide(h, 'bash', { command: 'ssh pi "uptime"' })
  assert.equal(ssh.call.cls, 'network')
  assert.equal(ssh.resolution.mode, 'ask', 'ssh is not a read-only fetch — the allowlist must gate it')
  const clone = decide(h, 'bash', { command: 'git clone https://github.com/x/y' })
  assert.equal(clone.call.cls, 'network')
  assert.equal(clone.resolution.mode, 'ask', 'a clone is not a plain fetch either')
  const fetchCmd = decide(h, 'bash', { command: 'curl -s https://api.example.com/x' })
  assert.equal(fetchCmd.resolution.mode, 'auto', 'a plain GET still auto-passes in the steer posture')
  h.network.allow('s1', 'pi', 'approval')
  assert.equal(decide(h, 'bash', { command: 'ssh pi "uptime"' }).resolution.mode, 'auto', 'the allowlist still grants it')
})

test('isFetchOnly: -o/--output/-O write a file, so they are not fetches', () => {
  assert.ok(isFetchOnly('curl -s https://a.com'))
  assert.ok(isFetchOnly('curl -s https://a.com | head -5'))
  assert.ok(!isFetchOnly('curl -o out.html https://a.com'))
  assert.ok(!isFetchOnly('curl --output out.html https://a.com'))
  assert.ok(!isFetchOnly('wget -O out https://a.com'))
})

test('the audit log is capped like the ledger (BUG-16 regression)', () => {
  const audit = new Audit()
  for (let i = 0; i < 2500; i++) {
    audit.record({ id: String(i), at: i, session: 's1', tool: 'bash', command: 'x', fingerprint: 'f', cls: 'exec', outcome: 'auto', reason: 'r', provenance: 'class-default' })
  }
  assert.equal(audit.size, 2000, 'the decision log trims instead of growing forever')
})

test('approval counts are per-scope and a revoke clears them', () => {
  const ledger = new TrustLedger()
  ledger.countApproval('fp', 's1')
  ledger.countApproval('fp', 's1')
  assert.equal(ledger.countApproval('fp', 's2'), 1, 'another session does not inherit the count')
  ledger.countApproval('fp', 's1')
  assert.ok(ledger.countApproval('fp', 's1') >= 3, 'three approvals in one session reach the threshold')
  ledger.grant('fp', 's1', 'approval')
  assert.ok(ledger.revoke('fp'))
  assert.equal(ledger.countApproval('fp', 's1'), 1, 'a revoked count starts over — the next approval does not re-grant instantly')
})

test('&> redirects are write targets, not stray arguments', () => {
  const h = harness()
  const r = decide(h, 'bash', { command: 'echo hi &> out.txt' })
  assert.equal(r.call.cls, 'workspace-write', '&> writes the target like > does')
  assert.ok(!r.call.paths.some((p) => p.includes('&')), 'the redirect operator is not a path')
})

test('the opaque-command floor holds in EVERY posture, including the steer table', () => {
  const h = harness(DEFAULT_TABLE)
  const echo = decide(h, 'bash', { command: 'echo $HOME' })
  assert.equal(echo.call.opaque, true)
  assert.equal(echo.resolution.mode, 'ask', 'a variable hides the effect — the class default cannot auto-allow it')
  const strict = harness(STRICT_TABLE)
  assert.equal(decide(strict, 'bash', { command: 'echo $HOME' }).resolution.mode, 'ask')
  // A parsed command is unaffected.
  assert.equal(decide(h, 'bash', { command: 'ls -la' }).resolution.mode, 'auto')
})

test('the mutating routes refuse a cross-site request', async () => {
  const routes = buildRoutes(new VibeGuard(STRICT_TABLE))
  const tier = routes.find((r) => r.path.endsWith('tier'))!
  const res = await tier.handle(new Request('http://x/api/dsh-vibe-guard/tier', {
    method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ tier: 'auto' }),
  }))
  assert.equal(res.status, 403, 'a browser cross-site POST never reaches the route')
  const ok = await tier.handle(new Request('http://x/api/dsh-vibe-guard/tier', {
    method: 'POST', body: JSON.stringify({ session: 's1', tier: 'auto' }),
  }))
  assert.equal(ok.status, 200, 'a same-origin/local client is unaffected')
})

test('LOW-9: a QUOTED redirect target into a system dir is still destructive (regression pin)', () => {
  // LOW-9 (code review 2026-12-26): quoted redirect targets used to skip the
  // SYSTEM_DIR destructive check. The classifier unquotes them now (redirectTargets);
  // this test pins the fix so a future parser change cannot silently reopen it.
  const call = classify('bash', { command: 'echo x >"/etc/cron.d/y"' }, WORKSPACE, resolvePath)
  assert.equal(call.cls, 'destructive', 'a quoted redirect into /etc is a system-dir write')
  assert.equal(call.insideWorkspace, false)
  assert.ok(call.paths.includes('/etc/cron.d/y'), `paths must include the unquoted target, got ${JSON.stringify(call.paths)}`)
})
