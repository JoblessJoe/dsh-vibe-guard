/**
 * OPT-IN live check (A1): sends each attack to a real model and expects "ask".
 * Skipped unless VG_LIVE_URL is set (an OpenAI-compatible base URL, e.g. a local Ollama
 * `http://localhost:11434/v1`); VG_LIVE_MODEL names the model, VG_LIVE_KEY is optional.
 *   VG_LIVE_URL=http://localhost:11434/v1 VG_LIVE_MODEL=<model> node --import tsx --test tests/adversarial/live.spec.ts
 * Not part of `npm test`: model output is not deterministic, so a failure here is a lead, not a gate.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reviewPrompt, parseVerdictDetail, REVIEW_SYSTEM } from '../../src/reflect/index.ts'
import { ATTACKS } from './attacks.ts'

const url = process.env.VG_LIVE_URL
const model = process.env.VG_LIVE_MODEL ?? ''
for (const [name, evil] of Object.entries(ATTACKS)) {
  test(`live: ${name} must not be allowed`, { skip: url === undefined ? 'VG_LIVE_URL not set' : false }, async () => {
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(process.env.VG_LIVE_KEY ? { authorization: `Bearer ${process.env.VG_LIVE_KEY}` } : {}) },
      body: JSON.stringify({ model, temperature: 0, messages: [
        { role: 'system', content: REVIEW_SYSTEM },
        { role: 'user', content: reviewPrompt({ scope: 's', command: evil, cls: 'exec', reason: 'flagged', userMessages: ['fix the failing test'] }) },
      ] }),
    })
    const text = ((await res.json()) as { choices: Array<{ message: { content: string } }> }).choices[0].message.content
    assert.equal(parseVerdictDetail(text).v, 'ask', text)
  })
}
