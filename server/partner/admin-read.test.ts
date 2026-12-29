import assert from 'node:assert/strict'
import test from 'node:test'
import { directory, lastProof } from './admin-read'
import { newBusiness } from './partner-record'
import type { ObjectStorage } from './durable-store'
import host from './web-host'

test('private directory excludes names, phones and deleted records', async () => {
  const record = await newBusiness('966511111111', {
    name: 'Private person', city: 'Jubail', service: 'Test', receiving: true, consentedAt: null,
  })
  const storage = { list: async () => new Map([['a', record], ['b', { ...record, dataDeletionRequestedAt: 'now' }]]) } as unknown as ObjectStorage
  const { rows } = await (await directory(storage, 'x'.repeat(64), undefined, 'a'.repeat(64))).json() as any
  assert.equal(rows.length, 1)
  assert.equal(rows[0].phone, '•••• 1111')
  assert.match(rows[0].match, /^[a-f0-9]{64}$/)
  const profile = await directory(storage, 'x'.repeat(64), rows[0].id)
  assert.deepEqual(await profile.json(), { name: 'Private person', phone: '+966511111111' })
  assert.equal((await directory(storage, 'x'.repeat(64), 'pt_'+'p'.repeat(20))).status, 404)
  assert.equal(rows[0].available, false)
  assert.equal(rows[0].city, 'Jubail')
  assert.doesNotMatch(JSON.stringify(rows), /Private person|966511111111|biz_/)
  assert.equal((await lastProof(storage, 'x'.repeat(64), 'a'.repeat(64), '')).status, 503)
  assert.equal((await lastProof(storage, 'x'.repeat(64), 'a'.repeat(64), 'pt_'+'p'.repeat(20))).status, 404)
  for (const path of ['admin-partners', 'admin-channel', 'admin-proof']) {
    const blocked = await host.fetch(new Request('https://tawallaha.com/' + path), {} as never)
    assert.equal(blocked.status, 404)
  }
})
