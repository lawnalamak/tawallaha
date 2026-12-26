import { test } from 'node:test'
import assert from 'node:assert/strict'
import { queue, backoff, advances, record, type Entry } from './wa/delivery.js'

test('only two bounded retries for a rate rejection inside the original time window', () => {
  const job = queue('fixture', 'hello', 0)
  job.attempts = 1
  for (const status of [0, 400, 401, 403, 408, 500, 502, 503, 504])
    assert.equal(backoff(job, status, 0, 60000), false)
  assert.equal(backoff(job, 429, 0, 5000), false)
  assert.ok(backoff(job, 429, 0, 60000))
  assert.equal(job.next, 5000)
  job.attempts++
  assert.ok(backoff(job, 429, 5000, 60000))
  assert.equal(job.next, 35000)
  job.attempts++
  assert.equal(backoff(job, 429, 35000, 60000), false)
})
test('delivery states do not regress or displace active invitation receipts', () => {
  assert.equal(advances('read', 'delivered'), false)
  assert.equal(advances('delivered', 'failed'), false)
  assert.equal(advances('failed', 'sent'), false)
  assert.equal(advances('accepted', 'sent'), true)
  let rows: Entry[] = record([], {
    id: 'ticket',
    at: 0,
    status: 'accepted',
    invite: { ticket: 'a', owner: 'b' },
  })
  for (let i = 0; i < 300; i++) rows = record(rows, { id: String(i), at: i, status: 'sent' })
  assert.equal(rows.length, 33)
  assert.equal(rows[0].id, 'ticket')
  assert.equal(record(rows, { id: 'new', at: 90000000, status: 'accepted' }).length, 1)
})
