import test from 'node:test'
import assert from 'node:assert/strict'
import { index, project, read } from './wa/admin-activity.js'
import { phoneOrigin, signature } from '../shared/phone-transport.js'
import type { Environment, Thread } from './wa/worker.js'

test('a read requires a current dedicated MAC before any access', async () => {
  const secret = 'a'.repeat(64)
  const env = { PARTNER_PHONE_SECRET: secret, TASKS_ORIGIN: phoneOrigin, PHONE_ID: '123', PARTNER_OTP_SENDER_ID: '123' } as Environment
  const at = String(Date.now() - 60000)
  const nonce = crypto.randomUUID()
  const auth = await signature(secret, ['tawallaha-admin-activity-v1', at, nonce].join('\n'))
  for (const time of [at, String(Date.now())]) {
    const req = new Request(phoneOrigin + '/bridge/admin/activity', {
      method: 'POST', headers: { 'x-tw-time': time, 'x-tw-nonce': nonce, 'x-tw-auth': auth },
    })
    assert.equal((await read(req, env)).status, 404)
  }
})

test('projection and directory do not export conversation content or expired references', async () => {
  const env = { PARTNER_PHONE_SECRET: 'a'.repeat(64), PUBLIC_FROM: '2025-01-01' } as Environment
  const now = Date.now()
  const thread = { lastInbound: Math.floor(now / 1000), expires: now + 4000, pending: [], history: ['private'],
    seen: [{ id: 'private', at: now }], deliveries: [{ id: 'private', status: 'delivered', at: now }] } as unknown as Thread
  const body = await (await project(env, 'private', thread)).text()
  assert.doesNotMatch(body, /private|"request":/)
  assert.equal(JSON.parse(body).user.requests, 0)
  assert.equal(JSON.parse(body).delivered, 1)
  const db = { get: async () => [{ room: 'private', until: now - 1 }] } as never
  assert.deepEqual(await (await index(db, new Request('https://chat.internal/admin-activity'))).json(), [])
})
