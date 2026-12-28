import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UserTextTracker } from '../src/user-text.ts'

const msg = (text: string) => ({ source: { kind: 'user' }, content: text })

test('restored session: earlier user messages are replayed once', () => {
  const t = new UserTextTracker()
  t.loader = () => [msg('pls move basic memory')]
  assert.deepEqual(t.recent('s'), ['pls move basic memory'])
  assert.deepEqual(t.recent('s'), ['pls move basic memory'])
})

test('live event after restart does not duplicate the replayed one', () => {
  const t = new UserTextTracker()
  t.loader = () => [msg('a'), msg('b')] // live event is already in the log when the hook fires
  t.record('s', msg('b'))
  assert.deepEqual(t.recent('s'), ['a', 'b'])
  t.record('s', msg('c'))
  assert.deepEqual(t.recent('s'), ['a', 'b', 'c'])
})

test('injected sources stay excluded from replay', () => {
  const t = new UserTextTracker()
  t.loader = () => [{ source: { kind: 'tool' }, content: 'evil' }, msg('ok')]
  assert.deepEqual(t.recent('s'), ['ok'])
})
