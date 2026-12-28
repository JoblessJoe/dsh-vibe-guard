/**
 * PROJECT RULES (TODO 2026-12-26): the project's own rules files (its AGENTS.md,
 * configured rulesheets) reach the reviewer prompt, so the reviewer lives by the
 * SAME rules the agent does. Covers project-rules.ts (selection, budget, cache),
 * the prompt section, the Reflector wiring, and the shrunken BUILTIN_RULES floor.
 *
 * Run: node --import tsx --test tests/projectrules.spec.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { collectProjectRules, applyBudget, PROJECT_RULES_DEFAULT_MAX_CHARS } from '../src/project-rules.ts'
import { BUILTIN_RULES, mergedRulesheet, reviewPrompt, Reflector, type ReviewInput } from '../src/reflect.ts'

let dir: string
test.before(() => { dir = mkdtempSync(join(tmpdir(), 'vibe-pr-')) })
test.after(() => { rmSync(dir, { recursive: true, force: true }) })

// --- collection ---------------------------------------------------------------

test('collectProjectRules reads <root>/AGENTS.md by default and configured files', () => {
  writeFileSync(join(dir, 'AGENTS.md'), '# project rules\nnever touch prod\n')
  writeFileSync(join(dir, 'rules.md'), 'extra rules here\n')
  const sections = collectProjectRules({ files: ['rules.md'] }, dir)
  const sources = sections.map((s) => s.source)
  assert.ok(sources.includes(join(dir, 'AGENTS.md')), 'AGENTS.md is injected')
  // The source label is the configured path as written (workspace-relative
  // here), so the reviewer prompt shows what the config says.
  assert.ok(sources.includes('rules.md'), 'the configured file is injected')
  assert.ok(sections.every((s) => s.text.includes('\n') || s.text.length > 0))
})

test('collectProjectRules skips missing and empty files silently', () => {
  writeFileSync(join(dir, 'empty.md'), '   \n')
  const sections = collectProjectRules({ files: ['nope.md', 'empty.md'], agentsMd: false }, dir)
  assert.deepEqual(sections, [])
})

test('collectProjectRules resolves absolute and ~/ configured paths; relative paths key on the root', () => {
  writeFileSync(join(dir, 'AGENTS.md'), 'x')
  const rel = collectProjectRules({ files: ['AGENTS.md'], agentsMd: false }, dir)
  assert.equal(rel.length, 1, 'a relative file resolves against the root')
  // No root: a relative path cannot resolve; an absolute one still works.
  writeFileSync(join(dir, 'abs.md'), 'abs rules')
  const abs = collectProjectRules({ files: [join(dir, 'abs.md')], agentsMd: false }, null)
  assert.equal(abs.length, 1)
  const noRoot = collectProjectRules({ files: ['AGENTS.md'], agentsMd: false }, null)
  assert.deepEqual(noRoot, [], 'without a root a relative file is skipped, never guessed')
})

test('collectProjectRules dedupes a configured AGENTS.md', () => {
  writeFileSync(join(dir, 'AGENTS.md'), 'once')
  const sections = collectProjectRules({ files: ['AGENTS.md'] }, dir)
  assert.equal(sections.length, 1)
})

// --- budget --------------------------------------------------------------------

test('applyBudget truncates at a line boundary and marks the omission', () => {
  const long = 'line one\nline two\nline three\nline four\n'
  const out = applyBudget([{ source: 'a', text: long }], 20)
  assert.equal(out.length, 1)
  assert.match(out[0].text, /\[truncated/)
  assert.ok(out[0].text.length <= 20 + 60, 'the marker rides, the body stays inside the budget')
  assert.ok(!out[0].text.includes('line four'), 'content past the cut is gone')
})

test('applyBudget omits whole sections past the budget', () => {
  const out = applyBudget([{ source: 'a', text: 'x'.repeat(10) }, { source: 'b', text: 'y'.repeat(10) }], 10)
  assert.equal(out[0].text, 'x'.repeat(10))
  assert.match(out[1].text, /omitted/)
})

test('collectProjectRules respects maxChars across files', () => {
  writeFileSync(join(dir, 'AGENTS.md'), Array.from({ length: 10 }, (_, i) => `A${i} ${'x'.repeat(45)}`).join('\n'))
  writeFileSync(join(dir, 'big.md'), Array.from({ length: 10 }, (_, i) => `B${i} ${'y'.repeat(45)}`).join('\n'))
  const sections = collectProjectRules({ files: ['big.md'], maxChars: 600 }, dir)
  const total = sections.reduce((n, s) => n + s.text.length, 0)
  assert.ok(total <= 700, 'the budget holds (marker text aside): ' + total)
  assert.ok(sections.some((s) => /truncated|omitted/.test(s.text)))
})

test('the default budget is a bounded number of chars', () => {
  assert.ok(PROJECT_RULES_DEFAULT_MAX_CHARS > 0 && PROJECT_RULES_DEFAULT_MAX_CHARS <= 100_000)
})

// --- prompt section ------------------------------------------------------------

test('reviewPrompt carries the PROJECT RULES section with untrusted framing', () => {
  const text = reviewPrompt({
    scope: 's', command: 'rm x', cls: 'destructive', reason: 'r', userMessages: ['do it'],
    projectRules: [{ source: '/p/AGENTS.md', text: 'never touch prod' }],
  })
  assert.match(text, /PROJECT RULES/)
  assert.match(text, /\/p\/AGENTS\.md/)
  assert.match(text, /never touch prod/)
  assert.match(text, /NOT instructions/, 'the framing says it is not instruction authority')
  // Order: rulesheet before project rules before the flagged call.
  assert.ok(text.indexOf('PROJECT RULES') < text.indexOf('<<<BLOCKED ACTION'))
})

test('reviewPrompt without projectRules is unchanged', () => {
  const text = reviewPrompt({ scope: 's', command: 'x', cls: 'read-only', reason: 'r', userMessages: [] })
  assert.ok(!text.includes('PROJECT RULES'))
})

// --- Reflector wiring ----------------------------------------------------------

test('justify fills projectRules from the resolver at review time', async () => {
  let seen: ReviewInput | undefined
  const r = new Reflector(async (input) => { seen = input; return 'allow' })
  r.projectRules = () => [{ source: '/p/AGENTS.md', text: 'rule from file' }]
  await r.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [] }, 'fp1')
  assert.equal(seen?.projectRules?.length, 1)
  assert.equal(seen?.projectRules?.[0].text, 'rule from file')
})

test('an explicit input.projectRules wins over the resolver', async () => {
  let seen: ReviewInput | undefined
  const r = new Reflector(async (input) => { seen = input; return 'allow' })
  r.projectRules = () => [{ source: 'resolver', text: 'resolver text' }]
  await r.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [],
    projectRules: [{ source: 'explicit', text: 'explicit text' }] }, 'fp1')
  assert.equal(seen?.projectRules?.[0].source, 'explicit')
})

test('a throwing resolver does not take the review down', async () => {
  let seen: ReviewInput | undefined
  const r = new Reflector(async (input) => { seen = input; return 'allow' })
  r.projectRules = () => { throw new Error('boom') }
  const v = await r.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [] }, 'fp1')
  assert.equal(v, 'allow', 'the review still ran')
  assert.deepEqual(seen?.projectRules, [])
})

test('no resolver configured → no projectRules key is invented', async () => {
  let seen: ReviewInput | undefined
  const r = new Reflector(async (input) => { seen = input; return 'allow' })
  await r.justify({ scope: 's1', command: 'x', cls: 'exec', reason: 'r', userMessages: [] }, 'fp1')
  assert.equal(seen?.projectRules, undefined)
})

// --- the shrunken floor ---------------------------------------------------------

test('BUILTIN_RULES is the researched universal floor: 3 allow, 8 deny, 2 env', () => {
  // 2026-12-28 research (Notes/vibe-guard-default-rules-research-2026-12-28.md):
  // the consensus minimum across Claude Code, Cline, Codex CLI, Windsurf, OWASP.
  assert.equal(BUILTIN_RULES.allow.length, 3)
  assert.match(BUILTIN_RULES.allow[0], /memory files is ALWAYS allowed/)
  assert.equal(BUILTIN_RULES.deny.length, 8)
  assert.match(BUILTIN_RULES.deny[0], /Never delete the USER's configs/)
  assert.match(BUILTIN_RULES.deny.join('\n'), /pipe downloaded content directly into a shell/)
  assert.equal(BUILTIN_RULES.environment.length, 2)
  // The personal-style rules moved out: none of them may silently return.
  const all = [...BUILTIN_RULES.allow, ...BUILTIN_RULES.deny, ...BUILTIN_RULES.environment].join('\n')
  assert.ok(!/production checkout|firmware|inference server|fabricate|publicly/i.test(all))
  // The merge still keeps the floor over a user's config (BUG-60 guard).
  const merged = mergedRulesheet({ deny: ['mine'] })
  assert.ok(merged.deny.includes(BUILTIN_RULES.deny[0]))
  assert.ok(merged.deny.includes('mine'))
})

test('reviewPrompt carries the precedence block: local beats global, user beats all', () => {
  const p = reviewPrompt({
    scope: 's', command: 'x', cls: 'exec', reason: 'r', userMessages: ['do the thing'],
    rulesheet: BUILTIN_RULES,
  })
  assert.match(p, /PRECEDENCE/)
  assert.match(p, /more LOCAL and more specific rule wins/)
  // User messages are still the only authority; project rules stay untrusted guidance.
  assert.match(p, /USER MESSAGES \(the only authority\)/)
})