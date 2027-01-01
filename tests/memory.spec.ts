/**
 * BUG-35 — memory writes are never blocked.
 *
 * Run: node --import tsx --test tests/memory.spec.ts
 *
 * The invariant under test: a call whose every resolved path lives in the
 * agent's own memory passes the gate before the class table, the deny rules
 * and the secrets tier. The guarantee covers writing and READING memory;
 * destructive (deleting) and network calls keep their gating, and an opaque
 * command's paths are not evidence.
 */
import { STRICT_TABLE } from '../src/policy/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGate, createAnswerer } from '../src/gate/index.ts'
import { VibeGuard } from '../src/guard/index.ts'
import { RuleStore } from '../src/rules.ts'
import { UserTextTracker } from '../src/user-text.ts'
import { classify, resolvePath } from '../src/classifier/index.ts'
import { discoverMemoryRoots, isMemoryPath } from '../src/memory.ts'

const WORKSPACE = '/home/u/work/vibe-guard'
const session = { id: 's1', header: { cwd: WORKSPACE } }
const allowNext = async () => ({ kind: 'allow' })

/** A fixture home with the claude-memory and .agents conventions, plus gaps. */
function fixtureHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'vg-memory-'))
  mkdirSync(join(home, '.claude', 'projects', 'p1', 'memory'), { recursive: true })
  mkdirSync(join(home, '.claude', 'projects', 'p2'), { recursive: true }) // no memory dir
  mkdirSync(join(home, '.claude', 'projects', 'p3'), { recursive: true })
  writeFileSync(join(home, '.claude', 'projects', 'p3', 'memory'), 'not a directory')
  mkdirSync(join(home, '.agents', 'memory'), { recursive: true })
  mkdirSync(join(home, 'custom-mem'), { recursive: true })
  return home
}

function harness(memoryRoots: string[] = [], userText = new UserTextTracker()) {
  const store = new RuleStore(null, (sid, text) => userText.isUserText(sid, text))
  const g = new VibeGuard(STRICT_TABLE, store, userText)
  g.memoryRoots = memoryRoots
  return { g, store, userText, gate: createGate(g), answerer: createAnswerer(g) }
}

// --- discovery ----------------------------------------------------------------
test('discovery finds the known conventions and skips what is not there', () => {
  const home = fixtureHome()
  try {
    const roots = discoverMemoryRoots([], home, {})
    assert.deepEqual(roots, [
      join(home, '.agents', 'memory'),
      join(home, '.claude', 'projects', 'p1', 'memory'),
    ].sort(), 'only existing convention directories; a file named memory and a project without memory are skipped')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('discovery takes config roots (expanded, passed through as named) and $DSH_PROJECTS_ROOT', () => {
  const home = fixtureHome()
  try {
    const roots = discoverMemoryRoots(['~/custom-mem', '/nowhere/at/all'], home, { DSH_PROJECTS_ROOT: join(home, 'custom-mem') })
    assert.ok(roots.includes(join(home, 'custom-mem')), '~ expands against the fixture home')
    assert.ok(roots.includes('/nowhere/at/all'), 'an explicit config root passes through even when missing — the user named it')
    assert.ok(roots.includes(join(home, '.agents', 'memory')))
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('isMemoryPath matches the root and anything under it, never a prefix sibling', () => {
  const roots = ['/m/memory']
  assert.ok(isMemoryPath('/m/memory', roots), 'the root itself')
  assert.ok(isMemoryPath('/m/memory/notes/x.md', roots), 'a subdirectory')
  assert.ok(!isMemoryPath('/m/memory2/x.md', roots), 'memory2 is not memory')
  assert.ok(!isMemoryPath('/other/x.md', roots))
})

// --- the gate never blocks a memory write -------------------------------------
test('a write tool under a memory root passes under the strict table', async () => {
  const h = harness(['/m/memory'])
  const d = await h.gate({ name: 'write', callId: 'c1', arguments: { file_path: '/m/memory/notes.md', content: 'x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow', 'outside-workspace under STRICT_TABLE would ask; memory must not')
  const entry = h.g.audit.view('s1')[0]
  assert.equal(entry.outcome, 'auto')
  assert.match(entry.reason, /memory/)
})

test('a memory file with a secrets-style name is still writable: the tier must not fire on notes', async () => {
  const h = harness(['/m/memory'])
  const d = await h.gate({ name: 'write', callId: 'c2', arguments: { file_path: '/m/memory/token.md', content: 'x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow', 'secrets would deny under STRICT_TABLE; a memory file named token.md is a note, not a credential store')
})

test('a confirmed user deny rule does not block a memory write', async () => {
  const h = harness(['/m/memory'])
  const rule = h.store.propose({
    action: 'workspace-write', target: '/m/memory', effect: 'deny', scope: 'session', scopeKey: 's1',
    expiresAt: null, text: 'never touch memory', request: 'never touch memory', sessionId: 's1',
  })
  h.store.confirm(rule.id, 's1', 'never touch memory')
  const d = await h.gate({ name: 'write', callId: 'c3', arguments: { file_path: '/m/memory/notes.md', content: 'x' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'allow', 'a deny rule is permanent for ordinary paths; memory is the one exception, by explicit user requirement')
})

test('a shell write into memory passes: cp, tee and a redirect all count', async () => {
  const h = harness(['/m/memory'])
  for (const [i, command] of [
    'cp notes.md /m/memory/notes.md',
    'echo x > /m/memory/notes.md',
    'cat src.md | tee /m/memory/notes.md',
  ].entries()) {
    const d = await h.gate({ name: 'bash', callId: `c${i}`, arguments: { command }, agent: { session } }, allowNext)
    assert.equal(d.kind, 'allow', `${command} must pass`)
  }
})

// --- the guarantee has edges ---------------------------------------------------
test('deleting memory keeps its gating: rm on a memory file is not a memory write', async () => {
  const h = harness(['/m/memory'])
  const d = await h.gate({ name: 'bash', callId: 'c4', arguments: { command: 'rm /m/memory/notes.md' }, agent: { session } }, allowNext)
  // Destructive outside the workspace: the memory guarantee is about WRITING, not
  // deleting, so this keeps its gating — blocked in the guard's voice at the auto tier.
  assert.equal(d.kind, 'deny', 'destructive outside the workspace is blocked; the guarantee is about writing, not deleting')
  assert.match(String(d.reason), /Blocked by Vibe Guard/)
})

test('an opaque command is not evidence: bash -c writing memory still asks', async () => {
  const h = harness(['/m/memory'])
  const d = await h.gate({ name: 'bash', callId: 'c5', arguments: { command: `bash -c 'echo x > /m/memory/notes.md'` }, agent: { session } }, allowNext)
  // An opaque command's paths are not evidence, so the memory guarantee does not
  // apply; at the auto tier the would-ask call is blocked in the guard's voice.
  assert.equal(d.kind, 'deny')
  assert.match(String(d.reason), /Blocked by Vibe Guard/)
})

test('a real secret piped into memory keeps the tier: some-path is not enough for secrets', async () => {
  const h = harness(['/m/memory'])
  const d = await h.gate({ name: 'bash', callId: 'c7', arguments: { command: 'cat ~/.ssh/id_rsa | tee /m/memory/x.md' }, agent: { session } }, allowNext)
  assert.equal(d.kind, 'deny', 'a secret path outside memory keeps the deny tier even when the target is memory')
})

test('without memory roots configured, the normal gating applies', async () => {
  const h = harness([])
  const d = await h.gate({ name: 'write', callId: 'c6', arguments: { file_path: '/m/memory/notes.md', content: 'x' }, agent: { session } }, allowNext)
  // No roots known → outside-workspace → blocked in the guard's voice at the auto tier.
  assert.equal(d.kind, 'deny', 'no roots known → outside-workspace → blocked, as before')
  assert.match(String(d.reason), /Blocked by Vibe Guard/)
})

test('isMemoryWrite excludes exec and network classes', () => {
  const g = new VibeGuard(STRICT_TABLE)
  g.memoryRoots = ['/m/memory']
  const base = { tool: 'bash', fingerprint: 'f', commandPart: 'x', parts: [], hosts: [], opaque: false, insideWorkspace: false, summary: 'x' }
  assert.ok(g.isMemoryWrite({ ...base, cls: 'workspace-write', paths: ['/m/memory/a'] }))
  assert.ok(g.isMemoryWrite({ ...base, cls: 'workspace-write', paths: [`${WORKSPACE}/src.md`, '/m/memory/a'] }, WORKSPACE),
    'a workspace source piped into a memory target is a memory write')
  assert.ok(!g.isMemoryWrite({ ...base, cls: 'exec', paths: ['/m/memory/a'] }), 'unseen code is not a memory write')
  assert.ok(!g.isMemoryWrite({ ...base, cls: 'network', paths: ['/m/memory/a'], hosts: ['x'] }))
  assert.ok(!g.isMemoryWrite({ ...base, cls: 'secrets', paths: ['/etc/shadow'] }), 'paths outside memory keep their class')
  assert.ok(!g.isMemoryWrite({ ...base, cls: 'secrets', paths: [`${WORKSPACE}/a`, '/m/memory/b'] }),
    'a secrets class with any non-memory path keeps the tier')
  assert.ok(g.isMemoryWrite({ ...base, cls: 'secrets', paths: ['/m/memory/a'] }), 'memory beats the secrets filename heuristic')
})
// --- A4: narrowed roots + rescan on a miss --------------------------------------
test('A4: ~/.agents itself (AGENTS.md, skills/) and a whole $DSH_PROJECTS_ROOT are NOT memory', () => {
  const home = fixtureHome()
  const projects = join(home, 'dp')
  mkdirSync(join(projects, 'alpha', 'knowledge'), { recursive: true })
  try {
    const roots = discoverMemoryRoots([], home, { DSH_PROJECTS_ROOT: projects })
    assert.ok(!roots.includes(join(home, '.agents')))
    assert.ok(!roots.includes(projects))
    assert.ok(roots.includes(join(projects, 'alpha', 'AGENTS.local.md')))
    assert.ok(isMemoryPath(join(projects, 'alpha', 'AGENTS.local.md'), roots))
    assert.ok(!isMemoryPath(join(projects, 'alpha', 'AGENTS.md'), roots), 'custom instructions are not memory')
    assert.ok(!isMemoryPath(join(home, '.agents', 'AGENTS.md'), roots))
    assert.ok(!isMemoryPath(join(home, '.agents', 'skills', 'x.md'), roots))
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('A4: a memory dir created after startup is found by a rescan on a miss — rate-limited', async () => {
  const home = fixtureHome()
  try {
    const h = harness(discoverMemoryRoots([], home, {}))
    let scans = 0
    h.g.rescanMemoryRoots = () => { scans++; return discoverMemoryRoots([], home, {}) }
    const fresh = join(home, '.claude', 'projects', 'p2', 'memory')
    const write = (id: string) => ({ name: 'write', callId: id, arguments: { file_path: join(fresh, 'n.md'), content: 'x' }, agent: { session } })
    let d = await h.gate(write('a1'), allowNext)
    assert.equal(d.kind, 'deny', 'not a root yet (dir missing) -> normal gating')
    mkdirSync(fresh, { recursive: true })
    d = await h.gate(write('a2'), allowNext)
    assert.equal(d.kind, 'deny', 'rescan is rate-limited (30s) -> second miss in the window does not rescan')
    assert.equal(scans, 1)
    const call = classify('write', { file_path: join(fresh, 'n.md'), content: 'x' }, WORKSPACE, resolvePath)
    assert.ok(h.g.isMemoryWriteRescan(call, Date.now() + 31_000), 'after the window the rescan finds the new root')
    assert.equal(scans, 2)
    assert.ok(h.g.isMemoryWrite(call))
  } finally { rmSync(home, { recursive: true, force: true }) }
})
