import assert from 'node:assert/strict'
import test from 'node:test'
import { overview } from '../../server/personal/admin-read.js'
import { emptyState } from '../../server/personal/state.js'
import host from '../../server/personal/worker.js'

test('read model strips account identity, request text and review traffic', async () => {
  const profile = { id: 'private-id', identity: 'private-account', name: 'private-name', phoneMasked: '•••• 0123', city: 'الجبيل' }
  const state = emptyState()
  state.requests.push({ id: 'private-ref', status: 'completed', title: 'private-title',
    detail: 'private-detail', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never)
  assert.equal(await overview({ ...profile, reviewer: true }, state), null)
  const result = await overview(profile, state)
  assert.equal(result?.user.city, 'الجبيل')
  assert.equal(result?.user.phone, '•••• 0123')
  assert.equal(result?.requests[0]?.status, 'completed')
  assert.doesNotMatch(JSON.stringify(result), /private-/)
  assert.equal((await host.fetch(new Request('https://tawallaha.com/admin-activity'), {} as never)).status, 404)
})
