import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PageAsk, RequestStatus } from '../../../../../shared/contracts/admin/index.js'
import { letters, setup, T } from './index-harness.js'

const MANY = 10_000
const rq = (n: number) => `rq_${letters(n)}`
const us = (n: number) => `us_${letters(n)}`
/** Request `n`, newer than every lower one, so that newest first is descending `n`. */
const created = (n: number) => T - 1_000_000 + n * 10
const request = (n: number, record: object = {}, version = T) =>
  ({ type: 'upsert', resource: 'requests', version, record: { id: rq(n), status: 'new', createdAt: created(n), ...record } })
const person = (n: number, record: object = {}, version = T) =>
  ({ type: 'upsert', resource: 'users', version, record: { id: us(n), createdAt: created(n), ...record } })
const remove = (resource: 'requests' | 'users', n: number, version = T + 1) =>
  ({ type: 'delete', resource, version, id: resource === 'requests' ? rq(n) : us(n) })
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** Every page from the newest, calling `between` before each following one. */
async function walk(read: ReturnType<typeof setup>['read'], resource: string, ask: Partial<PageAsk> = {}, between?: (page: number) => Promise<void>) {
  const pages: any[] = []
  let cursor: string | undefined
  do {
    const { status, body } = await read(resource, { ...ask, ...(cursor && { cursor }) })
    assert.equal(status, 200)
    pages.push(body)
    cursor = body.next
    if (cursor) await between?.(pages.length)
  } while (cursor && pages.length < 1000)
  return pages
}
const ids = (pages: any[]) => pages.flatMap((p) => p.rows.map((r: any) => r.id as string))

test('ten thousand requests are all reachable, newest first, a page at a time, with nothing left out', async () => {
  const { feed, read } = setup()
  await feed(range(0, MANY).map((n) => request(n)))
  await feed([{ type: 'coverage', resource: 'requests', version: T, complete: true, since: 0 }])
  const pages = await walk(read, 'requests')
  assert.equal(pages.length, 50)
  assert.deepEqual(ids(pages), range(0, MANY).reverse().map(rq))
  assert.deepEqual([pages[0].total, pages[49].total, pages[0].partial], [MANY, MANY, undefined])
  assert.deepEqual([pages[0].prev, pages[49].next], [undefined, undefined])
  // And back again, to the same pages.
  const back = (await read('requests', { cursor: pages[2].prev })).body
  assert.deepEqual(back.rows, pages[1].rows)
  assert.equal((await read('requests', { cursor: back.prev })).body.prev, undefined, 'the first page has nothing before it')
})

test('ten thousand people are paged the same way', async () => {
  const { feed, read } = setup()
  await feed(range(0, MANY).map((n) => person(n)))
  const pages = await walk(read, 'users')
  assert.deepEqual([ids(pages).length, new Set(ids(pages)).size, ids(pages)[0], ids(pages).at(-1)], [MANY, MANY, us(MANY - 1), us(0)])
})

test('updates, deletions and arrivals while browsing move nothing that stays', async () => {
  const { feed, read } = setup()
  await feed(range(0, MANY).map((n) => request(n)))
  const gone = new Map<number, number>()
  let arrived = MANY
  let version = T + 100
  const pages = await walk(read, 'requests', {}, async (page) => {
    const lowest = MANY - page * 200
    version += 10
    // Delete the very row the cursor points at, one already shown and two not yet shown; change some on both sides.
    const doomed = [lowest, lowest + 5, lowest - 3, lowest - 201].filter((n) => n >= 0 && n < MANY && !gone.has(n))
    for (const n of doomed) gone.set(n, page)
    const changed = [lowest + 1, lowest - 1, lowest - 50].filter((n) => n >= 0 && n < MANY && !gone.has(n))
    await feed([
      ...doomed.map((n) => remove('requests', n, version)),
      ...changed.map((n) => request(n, { status: 'completed', completedAt: version }, version)),
      request(arrived++, {}, version),
    ])
  })
  const seen = ids(pages)
  assert.equal(new Set(seen).size, seen.length, 'nothing is shown twice')
  // Page `p` (from 1) starts after p-1 changes. Deleted before its turn, a row must not show; otherwise it must.
  const due = range(0, MANY).filter((n) => {
    const at = Math.floor((MANY - 1 - n) / 200) + 1
    return !gone.has(n) || gone.get(n)! >= at
  })
  const missed = due.filter((n) => !seen.includes(rq(n)))
  assert.deepEqual(missed, [], 'nothing that was there on its turn is skipped')
  for (const [n, after] of gone) {
    const shownOn = pages.findIndex((p) => p.rows.some((r: any) => r.id === rq(n))) + 1
    assert.ok(shownOn === 0 || shownOn <= after, `request ${n}, deleted after page ${after}, was shown on page ${shownOn}`)
  }
  assert.ok(!seen.includes(rq(MANY)), 'what arrives later belongs before the first page, not inside a later one')
  assert.equal(pages.at(-1).total, MANY - gone.size + (arrived - MANY))
})

test('a page reads about as much as it shows, never every record or every deletion', async () => {
  const { feed, read, watch } = setup()
  await feed([...range(0, 3000).map((n) => person(n)), ...range(0, 3000).map((n) => request(n, { userId: us(n) }))])
  await feed([...range(1000, 2000).map((n) => remove('requests', n)), ...range(0, 1000).map((n) => remove('users', n))])
  const first = (await read('requests', { limit: 25 })).body
  for (const [name, ask] of [['first page', {}], ['a later page', { cursor: first.next }], ['one status', { filters: { status: 'new' } }]] as const) {
    const touched = watch()
    const { body } = await read('requests', { limit: 25, ...ask })
    assert.equal(body.rows.length, 25, name)
    assert.ok(touched.gets.length <= 80, `${name}: ${touched.gets.length} keys read for 25 rows`)
    assert.ok(touched.lists.every((l) => l.limit !== undefined && l.limit <= 128), `${name}: an unbounded list`)
    assert.ok(touched.lists.reduce((sum, l) => sum + l.size, 0) <= 160, name)
    assert.ok(!touched.lists.some((l) => l.prefix === 'requests/' || l.prefix === 'users/'), `${name}: listed the records themselves`)
  }
})

test('a filter that matches little stops after its share and says where to go on', async () => {
  const { feed, read, watch } = setup()
  await feed(range(0, 5000).map((n) => request(n, { city: n % 2500 === 0 ? 'أبها' : 'الرياض' })))
  const touched = watch()
  const first = (await read('requests', { filters: { city: 'أبها' } })).body
  assert.ok(touched.gets.length < 2100, `${touched.gets.length} keys read`)
  assert.deepEqual([first.rows.length, first.total], [0, undefined])
  assert.ok(first.next, 'there is more to search')
  const pages = await walk(read, 'requests', { filters: { city: 'أبها' } })
  assert.deepEqual(ids(pages), [rq(2500), rq(0)])
})

test('status, several statuses, person, dates, completion, id and text each select the right records', async () => {
  const { feed, read, rows } = setup()
  const statuses: RequestStatus[] = ['new', 'completed', 'stuck', 'cancelled', 'contacting']
  await feed([person(1), person(2)])
  await feed(range(0, 50).map((n) => request(n, {
    status: statuses[n % 5], userId: us(1 + (n % 2)), city: n < 10 ? 'أبها' : 'جدة', language: 'ar', offersCount: n % 3,
    ...(n % 5 === 1 && { completedAt: T - 500 + (50 - n) }),
  })))
  const one = await read('requests', { filters: { status: 'stuck' } })
  assert.deepEqual([one.body.rows.map((r: any) => r.id), one.body.total], [range(0, 10).reverse().map((i) => rq(i * 5 + 2)), 10])
  const several = await read('requests', { filters: { status: 'new,contacting' }, limit: 7 })
  assert.deepEqual([several.body.rows.map((r: any) => r.id), several.body.total], [[49, 45, 44, 40, 39, 35, 34].map(rq), 20])
  assert.deepEqual(
    (await read('requests', { filters: { status: 'new,contacting' }, limit: 3, cursor: several.body.next })).body.rows.map((r: any) => r.id),
    [30, 29, 25].map(rq))
  assert.equal((await rows('requests', { filters: { userId: us(2) } })).length, 25)
  assert.equal((await rows('requests', { filters: { userId: us(2), status: 'stuck' } })).length, 5)
  assert.deepEqual((await rows('requests', { from: created(10), to: created(13) })).map((r) => r.id), [12, 11, 10].map(rq))
  assert.deepEqual((await rows('requests', { dir: 'asc', limit: 3 })).map((r) => r.id), [0, 1, 2].map(rq))
  // By completion, which runs the other way from creation here.
  assert.deepEqual(
    (await rows('requests', { timeField: 'completedAt', from: T - 500, to: T, filters: { status: 'completed' }, limit: 3 })).map((r) => r.id),
    [1, 6, 11].map(rq))
  assert.deepEqual((await rows('requests', { filters: { id: rq(7) } })).map((r) => r.id), [rq(7)])
  assert.deepEqual(await rows('requests', { filters: { id: 'users/anything' } }), [])
  assert.equal((await rows('requests', { q: 'أبها' })).length, 10)
  assert.equal((await rows('requests', { q: letters(33).slice(-4).toUpperCase() })).some((r) => r.id === rq(33)), true)
  assert.equal((await rows('requests', { filters: { hasOffers: 'no' } })).length, 17)
  assert.equal((await rows('requests', { filters: { language: 'en' } })).length, 0)
})

test('the queue of requests needing action is its own order: the longest waiting first', async () => {
  const { feed, read, send } = setup()
  await feed(range(0, 3000).map((n) => request(n)))
  await feed([request(2999 + 1, { status: 'stuck', attentionSince: T - 10 }), request(5, { status: 'needs_human', attentionSince: T - 900 }, T + 1),
    request(6, { status: 'needs_human' }, T + 1), request(7, { status: 'stuck', attentionSince: T - 500 }, T + 1)])
  const ask = { order: 'attention', dir: 'asc', filters: { status: 'stuck,needs_human' }, limit: 200 } as const
  const queue = async () => (await read('requests', ask)).body
  assert.deepEqual([(await queue()).rows.map((r: any) => r.id), (await queue()).total], [[5, 7, 3000, 6].map(rq), 4])
  await send(request(7, { status: 'in_progress' }, T + 2), request(5, { status: 'needs_human', attentionSince: T - 1 }, T + 2))
  assert.deepEqual((await queue()).rows.map((r: any) => r.id), [3000, 5, 6].map(rq))
})

test('totals, status counts and the fields on offer follow every change and deletion', async () => {
  const { feed, read, send } = setup()
  const look = async () => {
    const { total, counts, fields, dated } = (await read('requests', { limit: 1 })).body
    return { total, counts, city: fields.includes('city'), userId: fields.includes('userId'), dated }
  }
  await feed([person(1), request(1, { userId: us(1), city: 'أبها' }), request(2, { status: 'completed' }),
    { type: 'coverage', resource: 'requests', version: T, complete: true, since: 0 }])
  assert.deepEqual(await look(), { total: 2, counts: { new: 1, completed: 1 }, city: true, userId: true, dated: ['createdAt'] })
  await send(request(1, { status: 'stuck', userId: us(1) }, T + 1), request(2, { status: 'completed', completedAt: T }, T + 1))
  assert.deepEqual(await look(), { total: 2, counts: { stuck: 1, completed: 1 }, city: false, userId: true, dated: ['createdAt', 'completedAt'] })
  await send(remove('users', 1, T + 5))
  assert.equal((await look()).userId, false, 'a deleted person is no field of anything')
  await send(person(1, {}, T + 9))
  assert.equal((await look()).userId, true)
  await send(remove('requests', 1, T + 10), remove('requests', 2, T + 10))
  assert.deepEqual(await look(), { total: 0, counts: {}, city: false, userId: false, dated: ['createdAt', 'completedAt'] })
})

test('people are counted by their own statuses', async () => {
  const { feed, read } = setup()
  await feed([person(1, { status: 'active' }), person(2, { status: 'blocked' }), person(3, { status: 'active' })])
  const { rows, total } = (await read('users', { filters: { status: 'active' } })).body
  assert.deepEqual([rows.map((r: any) => r.id), total], [[us(3), us(1)], 2])
})

test('the queue holds only requests that wait for action, and only requests have one', async () => {
  const { feed, read } = setup()
  await feed([request(1), request(2, { status: 'stuck' }), person(1)])
  for (const status of ['', 'new,stuck']) {
    const { rows, total } = (await read('requests', { order: 'attention', dir: 'asc', filters: { status } })).body
    assert.deepEqual([rows.map((r: any) => r.id), total], [[rq(2)], 1], status)
  }
  assert.equal((await read('users', { order: 'attention' })).status, 400)
})

test('the requests of several persons are read together', async () => {
  const { feed, rows } = setup()
  await feed([person(1), person(2), person(3), ...range(0, 9).map((n) => request(n, { userId: us(1 + (n % 3)) }))])
  assert.deepEqual((await rows('requests', { filters: { userId: `${us(1)},${us(2)}` } })).map((r) => r.id), [7, 6, 4, 3, 1, 0].map(rq))
})

test('a deleted person is not named on any page, by any door into their requests', async () => {
  const { feed, read, send } = setup()
  await feed([person(1), ...range(0, 5).map((n) => request(n, { userId: us(1) }))])
  await send(remove('users', 1))
  assert.ok((await read('requests')).body.rows.every((r: any) => !('userId' in r)))
  assert.deepEqual((await read('requests', { filters: { userId: us(1) } })).body.rows, [])
  assert.deepEqual((await read('users')).body.rows, [])
})

test('a record keeps its place: the first creation time it was given stands', async () => {
  const { feed, rows, send } = setup()
  await feed([request(1), request(2)])
  const moved = request(1, { createdAt: T - 1, status: 'contacting' }, T + 1)
  assert.deepEqual(await send(moved, moved), ['applied', 'duplicate'])
  assert.deepEqual((await rows('requests')).map((r) => [r.id, r.createdAt, r.status]), [[rq(2), created(2), 'new'], [rq(1), created(1), 'contacting']])
  const bare = { type: 'upsert', resource: 'requests', version: T + 2, record: { id: rq(2), status: 'new' } }
  assert.deepEqual(await send(bare), ['applied'])
  assert.equal((await rows('requests'))[0].createdAt, created(2))
})

test('a page stays a partial reading until the producer vouches for the whole', async () => {
  const { feed, read } = setup()
  await feed(range(0, 30).map((n) => request(n)))
  const part = (await read('requests', { limit: 10 })).body
  assert.deepEqual([part.partial, part.counts, part.total], [true, undefined, 30])
  assert.equal((await read('requests', { limit: 10, cursor: part.next })).body.partial, true)
  await feed([{ type: 'coverage', resource: 'requests', version: T, complete: true, since: 0 }])
  assert.deepEqual((await read('requests', { limit: 10 })).body.counts, { new: 30 })
})

test('a cursor left past the end, or before the start, still leads somewhere sensible', async () => {
  const { feed, read, send } = setup()
  await feed(range(0, 6).map((n) => request(n)))
  const first = (await read('requests', { limit: 3 })).body
  const second = (await read('requests', { limit: 3, cursor: first.next })).body
  await send(...range(0, 3).map((n) => remove('requests', n)))
  const emptied = (await read('requests', { limit: 3, cursor: first.next })).body
  assert.deepEqual([emptied.rows, emptied.next, !!emptied.prev], [[], undefined, true])
  await send(remove('requests', 5), remove('requests', 4))
  const back = (await read('requests', { limit: 3, cursor: second.prev })).body
  assert.deepEqual([back.rows.map((r: any) => r.id), back.prev], [[rq(3)], undefined], 'the start of the list')
})

test('a question that is not one of the contract’s is refused', async () => {
  const { feed, call } = setup()
  await feed([request(1)])
  const good = { filters: {}, order: 'created', dir: 'desc', limit: 10 }
  assert.equal((await call('requests/query', good)).status, 200)
  for (const bad of [
    'not json', '[]', {}, { ...good, limit: 0 }, { ...good, limit: 201 }, { ...good, limit: 1.5 }, { ...good, dir: 'down' },
    { ...good, order: 'city' }, { ...good, cursor: 'a.1' }, { ...good, cursor: 'a.users/x' }, { ...good, filters: [] },
    { ...good, filters: { status: 1 } }, { ...good, from: 'x' }, { ...good, timeField: 'updatedAt' }, { ...good, extra: 1 },
    { ...good, q: 'x'.repeat(70_000) },
  ]) assert.equal((await call('requests/query', bad)).status, 400, JSON.stringify(bad).slice(0, 60))
})
