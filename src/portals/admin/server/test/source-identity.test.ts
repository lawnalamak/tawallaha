/**
 * The index holds one source's records. A source with another identity would name the same people and requests
 * otherwise, so its events are refused: nothing of theirs is stored, nothing held is removed, and no counter is given
 * until the first source vouches again. The producer keeps what is refused and sends it later (409).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COVERAGE_LASTS_MS } from '../../../../../shared/contracts/admin/index.js'
import { NOW, rq, setup, T, us } from './index-harness.js'

const person = (c: string, version = T) => ({ type: 'upsert', resource: 'users', version, record: { id: us(c), createdAt: T } })
const request = (c: string, of: string, version = T, status = 'contacting') =>
  ({ type: 'upsert', resource: 'requests', version, record: { id: rq(c), userId: us(of), status, createdAt: T } })
const promise = (version: number) => ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version, complete: true, since: 0 }))
const FINGERPRINT = `sr_${'a'.repeat(24)}`

/** A source `old` with one person and request, promised complete. */
async function fed(extra: object = {}) {
  const index = setup()
  index.from('old')
  assert.equal((await index.post({ events: [person('a'), request('a', 'a'), ...promise(T)], ...extra })).status, 200)
  return index
}
const listed = async (index: ReturnType<typeof setup>, resource = 'requests') => (await index.read(resource)).body
const everything = (index: ReturnType<typeof setup>) => index.rows('requests').then(async (r) => JSON.stringify([r, await index.rows('users')]))

test('another source is refused whole: nothing of its batch is stored and nothing held changes', async () => {
  const index = await fed()
  const held = await everything(index)
  index.at(NOW + 1000)
  index.from('new')
  // The same request id under another person: what a moved conversation would send.
  const refused = await index.post({ events: [person('b', T + 500), request('a', 'b', T + 500, 'cancelled'), ...promise(T + 500)] })
  assert.deepEqual([refused.status, refused.body], [409, { refused: 'other' }])
  assert.equal(await everything(index), held)
  assert.deepEqual((await listed(index, 'users')).rows.map((r: any) => r.id), [us('a')])
})

test('after a refusal no counter is given, the reason is said, and the first source restores them by vouching again', async () => {
  const index = await fed()
  assert.equal((await listed(index)).partial, undefined)
  index.at(NOW + 1000)
  index.from('new')
  await index.post({ events: [person('b')] })
  const stopped = await listed(index)
  assert.deepEqual([stopped.partial, stopped.counts, stopped.stopped], [true, undefined, { reason: 'other', at: NOW + 1000 }])
  const day = { from: NOW - 86_400_000, to: NOW + 86_400_000 }
  const figures = (await index.call('requests/figures', { current: day, previous: day, days: day, offsetMinutes: 180 })).body
  assert.deepEqual([figures.partial, figures.stopped], [true, { reason: 'other', at: NOW + 1000 }])
  // An old promise sent again says nothing new.
  index.from('old')
  index.at(NOW + 2000)
  assert.deepEqual(await index.send(...promise(T)), ['duplicate', 'duplicate'])
  assert.equal((await listed(index)).partial, true)
  assert.deepEqual(await index.send(...promise(NOW + 2000)), ['applied', 'applied'])
  const back = await listed(index)
  assert.deepEqual([back.partial, back.counts], [undefined, { contacting: 1 }])
  // Still said while it may be going on, and forgotten an hour after the last refusal.
  assert.ok(back.stopped)
  index.at(NOW + 1000 + COVERAGE_LASTS_MS + 1)
  assert.equal((await listed(index)).stopped, undefined)
})

test('a door that declares no identity imports nothing, even into an empty index, and says so', async () => {
  const index = setup()
  index.from(undefined)
  assert.deepEqual((await index.post({ events: [person('a')] })).body, { refused: 'undeclared' })
  const page = await listed(index, 'users')
  assert.deepEqual([page.rows, page.partial, page.stopped], [[], true, { reason: 'undeclared', at: NOW }])
  // It pinned nothing: the first declared source is taken.
  index.from('old')
  assert.deepEqual(await index.send(person('a')), ['applied'])
})

test('the pinned identity outlives a restart, and repeats of the refused batch change nothing', async () => {
  const index = await fed()
  const held = await everything(index)
  index.restart()
  index.from('new')
  for (let i = 0; i < 3; i++) assert.equal((await index.post({ events: [person('b', T + i)] })).status, 409)
  assert.equal(await everything(index), held)
  index.from('old')
  assert.deepEqual(await index.send(person('a'), request('a', 'a')), ['duplicate', 'duplicate'])
  assert.equal(await everything(index), held)
})

test("a producer that names itself is held to it, though the binding's name was copied with its settings", async () => {
  const index = await fed({ source: FINGERPRINT })
  for (const source of [`sr_${'b'.repeat(24)}`, undefined, 'anything else', 966500000000]) {
    const reply = await index.post({ events: [person('b', T + 1)], ...(source !== undefined && { source }) })
    assert.deepEqual([reply.status, reply.body], [409, { refused: 'other' }], String(source))
  }
  assert.equal((await index.post({ events: [person('a', T + 1)], source: FINGERPRINT })).status, 200)
})

test('a producer that begins to name itself is pinned from then, and a name not in the agreed form is not taken', async () => {
  const index = await fed()
  assert.equal((await index.post({ events: [person('a', T + 1)], source: '0500000000' })).status, 409)
  assert.equal((await index.post({ events: [person('a', T + 1)], source: FINGERPRINT })).status, 200)
  assert.equal((await index.post({ events: [person('a', T + 2)] })).status, 409)
})

test('a batch with nothing acceptable in it pins no one', async () => {
  const index = setup()
  index.from('faulty')
  assert.deepEqual(await index.send({ type: 'upsert', resource: 'users', version: T, record: { id: 'U-1' } }), ['rejected'])
  index.from('old')
  assert.deepEqual(await index.send(person('a')), ['applied'])
})

test('no answer and no stored note carries the other source', async () => {
  const index = await fed()
  index.from('secret-other-source')
  await index.post({ events: [person('b'), request('b', 'b')], source: `sr_${'c'.repeat(24)}` })
  const said = JSON.stringify([await listed(index), await listed(index, 'users')])
  for (const secret of ['secret-other-source', 'cccc', us('b'), rq('b')]) assert.ok(!said.includes(secret), secret)
})

test('a new source is never taken by itself: not after many tries, a long silence or a restart', async () => {
  const index = await fed()
  const held = await everything(index)
  for (const days of [0, 1, 30, 400]) {
    index.at(NOW + days * 86_400_000)
    index.restart()
    index.from('new')
    for (let i = 0; i < 20; i++) assert.equal((await index.post({ events: [person('b', T + i)] })).status, 409, `${days} days`)
  }
  assert.equal(await everything(index), held)
})
