/**
 * Shared constants (Group A, code review 2026-12-26): one definition each for
 * the map cap, the grant TTL, the user-message window, the block-voice phrase
 * family and the negation word list. These tests pin the drift that the old
 * duplicated literals allowed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

import { CALL_MAP_CAP, GRANT_TTL_MS, USER_MSG_KEEP } from '../src/consts.ts'
import { GUIDE_BLOCK_NOTE, NEGATION_SOURCE, OWN_STORE, REVIEWER_FAILURE_HEAD, blockedLead } from '../src/strings.ts'
import { classifierDenyReason } from '../src/gate/index.ts'
import { GRANT_TTL_MS as LEDGER_TTL } from '../src/ledger.ts'
import { CAPABILITY_TTL_MS } from '../src/capabilities.ts'
import { TIER_FILE, RULES_FILE, TELEMETRY_DB } from '../src/paths.ts'

/** All source of a module that is split across files under src/<name>/. */
function readModuleSources(name: string): string {
  const dir = new URL(`../src/${name}/`, import.meta.url)
  return readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n')
}

test('the grant TTL is ONE definition, shared by ledger and capabilities', () => {
  assert.equal(LEDGER_TTL, GRANT_TTL_MS)
  assert.equal(CAPABILITY_TTL_MS, GRANT_TTL_MS)
  assert.equal(GRANT_TTL_MS, 24 * 60 * 60 * 1000)
})

test('the map cap is exactly CALL_MAP_CAP and the check is >= (steady state = CAP, not CAP+1)', () => {
  assert.equal(CALL_MAP_CAP, 500)
  const src = readModuleSources('gate')
  // Every capped-map insert checks `size >= CALL_MAP_CAP` BEFORE the set; the
  // old `> 500` / `> CHAT_NOTE_CAP` left each map at CAP+1 (LOW-11).
  const checks = [...src.matchAll(/\.size (>|>=) (?:CALL_MAP_CAP|500|CHAT_NOTE_CAP)/g)]
  assert.ok(checks.length >= 5, `expected at least 5 cap checks, saw ${checks.length}`)
  for (const m of checks) assert.equal(m[1], '>=', 'the cap check must be >=, so the steady state is exactly CAP')
  assert.equal(/CHAT_NOTE_CAP/.test(src), false, 'CHAT_NOTE_CAP is gone — chatNotes uses CALL_MAP_CAP')
})

test('the guide note quotes the gate\'s actual block phrase', () => {
  // The system-prompt guide (index.ts) tells the agent what a block line means;
  // it must quote the lead the gate ACTUALLY produces, not a drifted wording.
  const lead = blockedLead('auto-approval classifier')
  assert.ok(lead.startsWith('Blocked by Vibe Guard ('), 'the lead names the guard')
  assert.ok(lead.includes('NOT by the user'), 'the lead says the user never decided')
  assert.ok(GUIDE_BLOCK_NOTE.includes('Blocked by Vibe Guard'), 'the guide note quotes the guard')
  assert.ok(GUIDE_BLOCK_NOTE.includes('NOT by the user'), 'the guide note quotes the key phrase')
  // The real deny reason still carries the lead verbatim.
  const deny = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it: x')
  assert.ok(deny.startsWith(lead), 'classifierDenyReason builds on the shared lead')
})

test('the reviewer-failure head is one constant used by both sides', () => {
  assert.equal(REVIEWER_FAILURE_HEAD, 'could not review it')
  // classifierDenyReason keys its retry hint on the constant: a head carrying
  // it gets the retry hint, anything else does not.
  const failure = classifierDenyReason('auto-approval classifier', `the auto-approval classifier ${REVIEWER_FAILURE_HEAD} (timed out)`)
  assert.match(failure, /Retry the exact call once/)
  const refusal = classifierDenyReason('auto-approval classifier', 'the auto-approval classifier refused it: too destructive')
  assert.match(refusal, /Do not retry or work around it/)
})

test('the negation word list is one shared source, compiled on both sides', () => {
  // The gate's userNamed and the tracker's researchRequested both build their
  // negation check from NEGATION_SOURCE — the drift-prone part (the word list)
  // has exactly one definition. The WINDOWS stay module-local on purpose.
  const gateSrc = readModuleSources('gate')
  const trackerSrc = readFileSync(new URL('../src/user-text.ts', import.meta.url), 'utf8')
  assert.match(gateSrc, /new RegExp\(NEGATION_SOURCE/, 'gate.ts compiles the shared source')
  assert.match(trackerSrc, /new RegExp\(`\$\{NEGATION_SOURCE\}/, 'user-text.ts compiles the shared source')
  // The shared source still matches what the old literals matched.
  const re = new RegExp(NEGATION_SOURCE, 'i')
  assert.ok(re.test("don't install that"))
  assert.ok(re.test('do not install that'))
  assert.ok(re.test('never remove x'))
  assert.ok(!re.test('install that now'))
})

test('the own-store phrase is one definition (issue 3 regression guard)', () => {
  assert.equal(OWN_STORE, "the agent's own store (memory, telemetry, audit logs)")
  // telfixes.spec asserts the rulesheet references it three times; this pins
  // the constant itself so the phrase cannot be re-inlined anywhere.
  const src = readFileSync(new URL('../src/reflect/index.ts', import.meta.url), 'utf8')
  assert.equal(/const OWN_STORE = /.test(src), false, 'OWN_STORE is not redefined in reflect/index.ts')
})

test('plugin file paths live in one module', () => {
  assert.ok(TIER_FILE.endsWith('.dsh/vibe-guard-tier.json'))
  assert.ok(RULES_FILE.endsWith('.dsh/vibe-guard-rules.jsonl'))
  assert.ok(TELEMETRY_DB.endsWith('.dsh/vibe-guard/telemetry.sqlite'))
  // index.ts and telemetry.ts must not build the paths anymore (prose that
  // mentions the default location in a doc comment is fine — the check is for
  // path-construction code, i.e. homedir()/join() at the old sites).
  const indexSrc = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  const telemetrySrc = readFileSync(new URL('../src/tools/telemetry.ts', import.meta.url), 'utf8')
  assert.equal(/homedir\(\)/.test(indexSrc), false, 'index.ts builds no paths — it imports from paths.ts')
  assert.equal(/homedir\(\)/.test(telemetrySrc), false, 'telemetry.ts builds no paths — it imports TELEMETRY_DB from paths.ts')
})