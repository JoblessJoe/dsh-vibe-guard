/** C6: the committed lib/ must equal a fresh build of src/ (AGENTS.md: "keep it in sync").
 *  Escape hatch while iterating: DSH_SKIP_LIB_CHECK=1. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('lib/ equals a fresh build', { skip: process.env.DSH_SKIP_LIB_CHECK === '1' }, () => {
  const out = mkdtempSync(join(tmpdir(), 'vg-lib-'))
  execFileSync(process.execPath, ['scripts/build.mjs'], { env: { ...process.env, DSH_BUILD_OUT: out }, stdio: 'pipe' })
  const files = readdirSync(out).sort()
  assert.deepEqual(readdirSync('lib').sort(), files, 'lib/ file list differs — run `npm run build`')
  for (const f of files) assert.ok(readFileSync(join(out, f)).equals(readFileSync(join('lib', f))), `lib/${f} is stale — run \`npm run build\``)
})
