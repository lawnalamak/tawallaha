import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindingPhone } from './phone'

test('receipt accepts service failure only with a failed status and never trusts extra fields', async () => {
  const query = { state: 'a'.repeat(64), phone: '966500000021', challengeId: 'b'.repeat(32) }
  const read = (json: object) => bindingPhone({
    async fetch(url) {
      assert.equal(url, 'https://wa.internal/v1/partner/phone/code/status')
      return Response.json(json)
    },
  }, { codes: true }).code!.status!(query)
  for (const status of ['pending', 'delivered', 'failed']) {
    assert.deepEqual(await read({ status }), { status })
  }
  const failed = { status: 'failed', reason: 'service' }
  assert.deepEqual(await read(failed), failed)
  await assert.rejects(read({ status: 'delivered', reason: 'service' }))
  await assert.rejects(read({ status: 'failed', reason: 'raw provider data' }))
  await assert.rejects(read({ ...failed, phone: query.phone }))
})
