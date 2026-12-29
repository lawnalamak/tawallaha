import assert from 'node:assert/strict'
import test from 'node:test'
import { directory } from './admin-read'
import { newBusiness } from './partner-record'
import type { ObjectStorage } from './durable-store'
import host from './web-host'

test('private directory excludes names, phones and deleted records', async () => {
  const record = await newBusiness('966511111111', {
    name: 'Private person', city: 'Jubail', service: 'Test', receiving: true, consentedAt: null,
  })
  const storage = { list: async () => new Map([['a', record], ['b', { ...record, dataDeletionRequestedAt: 'now' }]]) } as unknown as ObjectStorage
  const { rows } = await (await directory(storage, 'x'.repeat(64))).json() as any
  assert.equal(rows.length, 1)
  assert.equal(rows[0].available, false)
  assert.equal(rows[0].city, 'Jubail')
  assert.doesNotMatch(JSON.stringify(rows), /Private person|966511111111|biz_/)
  for (const path of ['admin-partners', 'admin-channel']) {
    const blocked = await host.fetch(new Request('https://tawallaha.com/' + path), {} as never)
    assert.equal(blocked.status, 404)
  }
})
