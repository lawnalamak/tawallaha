import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizeHealth } from './wa/sender-health.js'

test('health diagnostics stay coarse and do not equate availability with delivery', () => {
  assert.equal(summarizeHealth(), 'unknown')
  assert.equal(summarizeHealth({ can_send_message: 'private' }), 'unknown')
  assert.equal(summarizeHealth({ can_send_message: 'AVAILABLE' }), 'available')
  assert.equal(summarizeHealth({ can_send_message: 'LIMITED' }), 'limited')
  assert.equal(summarizeHealth({ can_send_message: 'BLOCKED' }), 'blocked')
  assert.equal(summarizeHealth({ entities: [{ errors: [{ error_code: 131042 }] }] }), 'payment')
})
