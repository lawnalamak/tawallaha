/** The console's lists and overview over the real index, joined by the real service binding code. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ROLES, type Role, type Session } from '../../../../../shared/contracts/admin/index.js'
import { bindingSources } from '../binding.js'
import type { Sources, StaffRecord } from '../ports.js'
import { harness } from './harness.js'
import { letters, NOW, setup as indexSetup, T } from './index-harness.js'

const rq = (n: number) => `rq_${letters(n)}`
const us = (n: number) => `us_${letters(n)}`
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
const created = (n: number) => T - 3_600_000 + n * 10
const request = (n: number) => ({
  type: 'upsert', resource: 'requests', version: T,
  record: {
    id: rq(n), userId: us(n % 3), createdAt: created(n), city: n % 2 ? 'جدة' : 'الرياض', priority: 'normal', offersCount: n % 2,
    status: n % 10 === 0 ? 'stuck' : n % 10 === 1 ? 'completed' : 'new', ...(n % 10 === 0 && { attentionSince: created(n) }),
    ...(n % 10 === 1 && { completedAt: created(n) + 5 }),
  },
})
const people = range(0, 3).map((n) => ({ type: 'upsert', resource: 'users', version: T, record: { id: us(n), createdAt: created(n), city: 'أبها' } }))
const whole = ['requests', 'users'].map((resource) => ({ type: 'coverage', resource, version: T, complete: true, since: 0 }))

async function setup(events: unknown[] = [...range(0, 300).map(request), ...people, ...whole], overrides: { sourceTimeoutMs?: number } = {}) {
  const index = indexSetup()
  if (events.length) await index.feed(events)
  const asked: { method: string; path: string; body: string }[] = []
  const reader: { index: { status: number; body: unknown; hang?: boolean } } = { index: { status: 200, body: { separate: false } } }
  const binding = {
    fetch: async (incoming: Request) => {
      const path = new URL(incoming.url).pathname
      const body = incoming.method === 'POST' ? await incoming.text() : ''
      asked.push({ method: incoming.method, path, body })
      // What the reader says of the index its settings name. It is the reader's own answer, not the index's.
      if (path === '/v1/index' && reader.index.hang) return new Promise<never>(() => {})
      const answer = path === '/v1/index' ? reader.index : await index.call(path.slice('/v1/'.length), body || undefined, incoming.method)
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
    },
  }
  const h = await harness({ sources: bindingSources(binding, 'requests,users'), ...overrides })
  h.clock.now = NOW
  const signed = new Map<Role, Awaited<ReturnType<typeof h.signIn>>>()
  const as = async (role: Role) => {
    if (!signed.has(role)) {
      await h.addStaff(role, role)
      signed.set(role, await h.signIn(role))
    }
    return signed.get(role)!
  }
  const owner = await as('owner')
  const list = async (resource: string, query: object = {}, role: Role = 'owner') => (await (await as(role)).post(`/list/${resource}`, query))
  const inUse = async (role: Role = 'owner') => (await as(role)).get('/index')
  return { ...h, index, asked, reader, as, owner, list, inUse }
}
const idsOf = (body: any) => body.rows.map((r: any) => r.id as string)

test('a list is read one page at a time and followed by its cursors', async () => {
  const h = await setup()
  const first = (await h.list('requests', { pageSize: 25, sort: 'createdAt', dir: 'desc' })).body
  assert.deepEqual([idsOf(first), first.total, first.pageSize, first.sortable], [range(275, 300).reverse().map(rq), 300, 25, ['createdAt']])
  assert.deepEqual(first.counts, { new: 240, stuck: 30, completed: 30 })
  assert.equal(first.cursors.prev, undefined)
  const second = (await h.list('requests', { pageSize: 25, cursor: first.cursors.next })).body
  assert.equal(idsOf(second)[0], rq(274))
  const back = (await h.list('requests', { pageSize: 25, cursor: second.cursors.prev })).body
  assert.deepEqual(idsOf(back), idsOf(first))
  assert.deepEqual(idsOf((await h.list('requests', { pageSize: 3, sort: 'createdAt', dir: 'asc' })).body), [0, 1, 2].map(rq))
  assert.equal((await h.list('requests', { pageSize: 5000 })).body.pageSize, 200)
  assert.equal((await h.list('users', {})).body.total, 3)
  // Each question went to the index as one bounded page: nothing ever asked for all.
  assert.ok(h.asked.every((a) => a.method === 'POST' && JSON.parse(a.body).limit <= 200))
})

test('filters, search and the queue of requests needing action', async () => {
  const h = await setup()
  const stuck = (await h.list('requests', { filters: { status: 'stuck,needs_human', priority: 'normal' }, sort: 'attentionSince', dir: 'asc', pageSize: 200 })).body
  assert.deepEqual([idsOf(stuck), stuck.sortable], [range(0, 30).map((i) => rq(i * 10)), ['attentionSince']])
  assert.equal((await h.list('requests', { filters: { userId: us(1) }, pageSize: 200 })).body.rows.length, 100)
  assert.equal((await h.list('requests', { q: us(1), pageSize: 200 })).body.rows.length, 100, 'a whole person id finds their requests')
  assert.deepEqual(idsOf((await h.list('requests', { q: rq(42) })).body), [rq(42)])
  assert.deepEqual(idsOf((await h.list('users', { q: us(2) })).body), [us(2)])
  assert.equal((await h.list('requests', { q: 'جدة', pageSize: 200 })).body.rows.length, 150)
  assert.equal((await h.list('requests', { filters: { hasOffers: 'no' }, pageSize: 200 })).body.rows.length, 150)
  // A column the index cannot sort by leaves the list newest first, and says which it can.
  const sorted = (await h.list('requests', { sort: 'city', dir: 'asc', pageSize: 3 })).body
  assert.deepEqual([idsOf(sorted), sorted.sortable], [[299, 298, 297].map(rq), ['createdAt']])
})

test('a phone number typed into search never reaches the source', async () => {
  const h = await setup()
  for (const q of ['0551234567', '+966 55 123 4567', '٠٥٥١٢٣٤٥٦٧']) {
    const { body } = await h.list('requests', { q })
    assert.deepEqual([body.rows, body.total], [[], 0], q)
  }
  const before = h.asked.length
  assert.equal((await h.owner.get('/requests/0551234567')).status, 404)
  assert.equal(h.asked.length, before, 'nor is it asked for as a request id')
  assert.doesNotMatch(h.asked.map((a) => a.body).join(), /551|123|٠٥٥/)
  // Nor is a word too long for the source to take: it matches nothing, and is not a failure.
  assert.deepEqual((await h.list('requests', { filters: { city: 'س'.repeat(500) } })).body.rows, [])
  assert.equal(h.errors.length, 0)
})

test('what the index cannot answer is refused, not answered with nothing', async () => {
  const h = await setup()
  for (const query of [
    { filters: { need: 'x' } }, { filters: { assigneeId: 'x' } }, { from: 1, to: 2, timeField: 'updatedAt' },
  ]) assert.equal((await h.list('requests', query)).body.error, 'not_provided', JSON.stringify(query))
  assert.equal((await h.list('users', { filters: { abusive: 'yes' } })).body.error, 'not_provided')
  assert.equal((await h.list('users', { from: 1, to: 2, timeField: 'completedAt' })).body.error, 'not_provided')
  assert.equal((await h.list('requests', { filters: { language: 'ar' } })).body.error, 'not_provided', 'no record has a language')
  for (const cursor of ['a.1', 'x', 7]) assert.equal((await h.list('requests', { cursor })).body.error, 'invalid', String(cursor))
})

test('permissions hold on every page and cannot be probed through the source', async () => {
  const h = await setup()
  // Quality sees requests but not people.
  const page = (await h.list('requests', { pageSize: 200 }, 'quality')).body
  assert.ok(page.rows.every((r: any) => !('userId' in r)))
  assert.ok(!page.fields.includes('userId'))
  const before = h.asked.length
  assert.equal((await h.list('requests', { filters: { userId: us(1) } }, 'quality')).status, 403)
  assert.equal((await h.list('requests', { filters: { costUsd: '1' } }, 'quality')).status, 403)
  assert.equal(h.asked.length, before, 'a refused question is not asked')
  assert.deepEqual((await h.list('requests', { q: us(1) }, 'quality')).body.rows, [])
  assert.equal((await h.list('users', {}, 'quality')).status, 403)
  assert.equal((await h.list('requests', {}, 'finance')).status, 403)
})

test('one request is read by its id alone', async () => {
  const h = await setup()
  const view = (await h.owner.get(`/requests/${rq(7)}`)).body
  assert.deepEqual([view.id, view.city, view.detail], [rq(7), 'جدة', 'not_connected'])
  assert.equal((await h.owner.get(`/requests/${rq(999)}`)).status, 404)
  assert.equal((await h.owner.get('/requests/rq_nothing')).status, 404)
  assert.ok(h.asked.every((a) => a.path === '/v1/requests/query' && JSON.parse(a.body).limit === 1))
})

test('the overview is counted by the index and no record crosses the binding', async () => {
  const h = await setup()
  const { body } = await h.owner.get('/snapshot?preset=month')
  assert.deepEqual(
    ['requests', 'open', 'stuck', 'completed', 'newUsers', 'activeUsers'].map((key) => body.figures[key].value),
    [300, 270, 30, 30, 3, 3])
  assert.equal(body.daily.days.at(-1).count, 300)
  assert.deepEqual(h.asked.map((a) => `${a.method} ${a.path}`).sort(), ['POST /v1/requests/figures', 'POST /v1/users/figures'])
  assert.ok(!JSON.stringify(body).includes('rq_'))
})

test('a part reading lists what there is and counts nothing', async () => {
  const h = await setup([...range(0, 5).map(request), ...people])
  const page = (await h.list('requests', {})).body
  // Not even the total: a source that has gone silent still holds its old counters.
  assert.deepEqual([page.rows.length, page.partial, page.counts, page.total], [5, true, undefined, undefined])
  const queue = (await h.list('requests', { filters: { status: 'stuck,needs_staff' }, sort: 'attentionSince', dir: 'asc' })).body
  assert.deepEqual([queue.rows.length, queue.partial, queue.total], [1, true, undefined])
  assert.equal((await h.owner.get('/snapshot')).body.figures.requests.state, 'partial')
})

test('before any producer the screens say not connected', async () => {
  const h = await setup([])
  assert.equal((await h.list('requests', {})).body.error, 'not_connected')
  assert.equal((await h.owner.get('/snapshot')).body.figures.requests.state, 'not_connected')
  assert.equal(((await h.owner.get('/session')).body as Session).unavailable?.requests, undefined)
})

/** A source that answers these, whatever it is asked. */
async function odd(page: unknown, figures: unknown = page) {
  const source = { page: async () => structuredClone(page), figures: async () => structuredClone(figures) }
  const h = await harness({ sources: { requests: source } as unknown as Sources })
  await h.addStaff('owner', 'owner')
  return { owner: await h.signIn('owner'), errors: h.errors }
}
const good = { rows: [{ id: rq(1), status: 'new' }], asOf: 1, since: 0, total: 1, fields: ['id', 'status'], dated: [] }
const half = { created: 0, cancelled: 0, closed: 0, succeeded: 0, responseMs: 0, responses: 0, offers: 0, users: 0, conversations: 0, completed: 0, completionMs: 0, completions: 0 }
const tally = { total: 1, open: 1, stuck: 0, undated: 0, anonymous: 0, unfinished: 0, offerless: 0, answered: 0, current: half, previous: half, days: [], mix: {} }

test('a source that breaks the contract is unavailable, never half shown', async () => {
  assert.equal((await (await odd(good)).owner.post('/list/requests', { pageSize: 1 })).body.total, 1)
  for (const [name, broken] of Object.entries({
    'more rows than asked for': { ...good, rows: [good.rows[0], { id: rq(2), status: 'new' }] },
    'a wrong value': { ...good, rows: [{ id: rq(1), status: 'paid' }] },
    'no rows': { ...good, rows: undefined },
    'a cursor of another shape': { ...good, next: 'users/x' },
    'a negative total': { ...good, total: -1 },
    'an unknown status counted': { ...good, counts: { paid: 1 } },
    'fields that are no list': { ...good, fields: 'id' },
    'partial that is no yes or no': { ...good, partial: 'yes' },
  })) {
    const { owner, errors } = await odd(broken)
    assert.equal((await owner.post('/list/requests', { pageSize: 1 })).body.error, 'unavailable', name)
    assert.equal(errors.length, 1, name)
  }
})

test('numbers that are not numbers fail the figures', async () => {
  const figure = async (broken: object) => (await (await odd(good, { asOf: 1, since: 0, tally: broken })).owner.get('/snapshot')).body.figures.open
  assert.equal((await figure(tally)).value, 1)
  for (const broken of [
    { ...tally, total: -1 }, { ...tally, open: 'many' }, { ...tally, current: { ...half, users: 1.5 } }, { ...tally, previous: undefined },
    { ...tally, days: [['x', 1]] }, { ...tally, mix: { paid: 1 } }, {},
  ]) assert.deepEqual(await figure(broken), { state: 'failed' }, JSON.stringify(broken).slice(0, 80))
})

test('a paged source names records by derived ids only, so that whatever is listed can be opened', async () => {
  // Its cursors and its lookups by id are of that form; a record with another id would be listed and never found.
  for (const id of ['rq_abcd', 'us_abcdabcdabcdabcdabcdabcd']) {
    const page = async () => ({ rows: [{ id, status: 'new' as const }], asOf: NOW, since: 0, total: 1, fields: ['id', 'status'], dated: [] })
    const h = await harness({ sources: { requests: { page, figures: async () => ({ asOf: NOW, since: 0, tally: {} }) } } })
    h.clock.now = NOW
    await h.addStaff('owner', 'owner')
    const owner = await h.signIn('owner')
    const reply = await owner.post('/list/requests', {})
    assert.deepEqual([reply.status, reply.body], [503, { error: 'unavailable' }], id)
  }
})

test('when the source is refused the owner is told why, and no one else, with no number and nothing lost', async () => {
  const h = await setup()
  h.index.from('another-account')
  assert.equal((await h.index.post({ events: [request(900)] })).status, 409)
  for (const resource of ['requests', 'users']) {
    const owner = (await h.list(resource)).body
    assert.deepEqual([owner.partial, owner.total, owner.counts, owner.stopped], [true, undefined, undefined, { reason: 'other', at: NOW }], resource)
    assert.ok(owner.rows.length, 'what was imported is still listed')
    assert.ok(!JSON.stringify(owner).includes('another-account') && !JSON.stringify(owner).includes(rq(900)))
  }
  const home = (await h.owner.get('/snapshot')).body
  assert.deepEqual([home.stopped, home.figures.requests.state, home.asOf !== null], [{ reason: 'other', at: NOW }, 'partial', true])
  for (const role of ['general_manager', 'support', 'viewer'] as const) {
    const list = (await h.list('requests', {}, role)).body
    assert.deepEqual([list.partial, list.stopped], [true, undefined], role)
    assert.equal((await (await h.as(role)).get('/snapshot')).body.stopped, undefined, role)
  }
})

test('a reason that is not an agreed one is not passed on: the source is taken as faulty', async () => {
  for (const stopped of [{ reason: 'because', at: NOW }, { reason: 'other' }, 'other']) {
    const page = { rows: [], asOf: NOW, since: NOW, partial: true, fields: [], dated: [], stopped }
    const h = await harness({ sources: { users: { page: async () => page as never, figures: async () => ({ asOf: NOW, since: NOW, partial: true, tally: {}, stopped }) as never } } })
    h.clock.now = NOW
    await h.addStaff('owner', 'owner')
    const owner = await h.signIn('owner')
    assert.equal((await owner.post('/list/users', {})).status, 503)
    assert.equal((await owner.get('/snapshot')).body.figures.newUsers.state, 'failed')
  }
})

test('the offered producer identity reaches the owner alone, with that reason alone and in its form', async () => {
  const offered = `sr_${'a'.repeat(24)}`
  const answering = async (stopped: object) => {
    const page = { rows: [], asOf: NOW, since: NOW, partial: true, fields: [], dated: [], stopped }
    const h = await harness({ sources: { users: { page: async () => page as never, figures: async () => ({}) as never } } })
    h.clock.now = NOW
    const list = async (role: Role) => {
      await h.addStaff(role, role)
      return (await h.signIn(role)).post('/list/users', {})
    }
    return list
  }
  const list = await answering({ reason: 'unconfirmed', at: NOW, offered, secret: 'kept back' })
  assert.deepEqual((await list('owner')).body.stopped, { reason: 'unconfirmed', at: NOW, offered })
  assert.ok(!JSON.stringify((await list('general_manager')).body).includes('sr_'))
  for (const reason of ['mismatch', 'missing'] as const)
    assert.deepEqual((await (await answering({ reason, at: NOW }))('owner')).body.stopped, { reason, at: NOW })
  for (const wrong of [
    { reason: 'unconfirmed', at: NOW, offered: '966500000000' }, { reason: 'mismatch', at: NOW, offered },
    { reason: 'unconfirmed', at: NOW, offered: 7 },
  ]) assert.equal((await (await answering(wrong))('owner')).status, 503, JSON.stringify(wrong))
})

test('a source pinned before: the owner is told its name, the others not even that there is one', async () => {
  const h = await setup()
  h.index.restart({ expected: 'right-source' })
  h.index.from('right-source')
  assert.equal((await h.index.post({ events: [request(900)] })).status, 409)
  const notice = { reason: 'pinned', at: NOW, held: 'test-source' }
  for (const resource of ['requests', 'users']) assert.deepEqual((await h.list(resource)).body.stopped, notice, resource)
  assert.deepEqual((await h.owner.get('/snapshot')).body.stopped, notice)
  for (const role of ['general_manager', 'support', 'viewer'] as const) {
    for (const reply of [(await h.list('requests', {}, role)).body, (await (await h.as(role)).get('/snapshot')).body]) {
      assert.equal(reply.stopped, undefined, role)
      assert.ok(!JSON.stringify(reply).includes('test-source') && !JSON.stringify(reply).includes('pinned'), role)
    }
  }
})

test('a held name is passed on only in the agreed form and only with the one reason it belongs to', async () => {
  for (const stopped of [
    { reason: 'pinned', at: NOW, held: 'Has Space' }, { reason: 'pinned', at: NOW, held: 966500000000 },
    { reason: 'other', at: NOW, held: 'wa' },
  ]) {
    const page = { rows: [], asOf: NOW, since: NOW, partial: true, fields: [], dated: [], stopped }
    const h = await harness({ sources: { users: { page: async () => page as never, figures: async () => ({ asOf: NOW, since: NOW, partial: true, tally: {}, stopped }) as never } } })
    h.clock.now = NOW
    await h.addStaff('owner', 'owner')
    const owner = await h.signIn('owner')
    assert.equal((await owner.post('/list/users', {})).status, 503, JSON.stringify(stopped))
    assert.equal((await owner.get('/snapshot')).body.figures.newUsers.state, 'failed', JSON.stringify(stopped))
  }
})

test('the owner is told while a separate index is in use, and no longer once the reader is back on the first', async () => {
  const h = await setup()
  const first = await h.inUse()
  assert.deepEqual([first.status, first.body], [200, {}])

  h.reader.index = { status: 200, body: { separate: true, name: 'after-typo' } }
  assert.deepEqual((await h.inUse()).body, { separate: 'after-typo' })
  // It is a question only: nothing is written, moved or switched by asking it.
  assert.deepEqual(h.asked.filter((q) => q.path === '/v1/index').map((q) => [q.method, q.body]), [['GET', ''], ['GET', '']])

  h.reader.index = { status: 200, body: { separate: false } }
  assert.deepEqual((await h.inUse()).body, {})
})

test('no other role learns of a separate index or its name, and the reader is not even asked for them', async () => {
  const h = await setup()
  h.reader.index = { status: 200, body: { separate: true, name: 'after-typo' } }
  const others = ROLES.filter((role) => role !== 'owner')
  for (const role of others) {
    const answer = await h.inUse(role)
    assert.deepEqual([answer.status, answer.body], [200, {}], role)
  }
  assert.equal(h.asked.filter((q) => q.path === '/v1/index').length, 0)
  for (const [resource, role] of [['requests', 'support'], ['users', 'general_manager']] as const)
    assert.ok(!JSON.stringify((await h.list(resource, {}, role)).body).includes('after-typo'), role)
})

test('an old, failing or unclear reader is told to the owner as unverified, never as the first index, and no name with it', async () => {
  const h = await setup()
  for (const [status, body] of [
    // A reader from before the question answers 404; 501 is what it says of records nothing has fed.
    [404, {}], [501, {}], [500, {}], [503, { name: 'after-typo' }], [302, {}],
    [200, {}], [200, { separate: true }], [200, { separate: true, name: 'PRIVATE TEXT' }], [200, { separate: 'yes', name: 'after-typo' }],
    [200, { separate: 'false' }], [200, null], [200, 'PRIVATE TEXT'],
  ] as const) {
    h.reader.index = { status, body }
    const answer = await h.inUse()
    assert.deepEqual([answer.status, answer.body], [200, { unverified: true }], JSON.stringify([status, body]))
  }
  assert.equal(h.errors.length, 12, 'each failure is reported to the operator')
})

test('a reader that does not answer in time is unverified', async () => {
  const h = await setup(undefined, { sourceTimeoutMs: 50 })
  h.reader.index = { status: 200, body: { separate: false }, hang: true }
  assert.deepEqual((await h.inUse()).body, { unverified: true })
})

test('the answer follows the reader: unverified drops the name, and recovery is by a confirmed answer only', async () => {
  const h = await setup()
  const separate = { status: 200, body: { separate: true, name: 'after-typo' } }
  const seen: unknown[] = []
  for (const next of [separate, { status: 503, body: {} }, separate, { status: 404, body: {} }, { status: 200, body: { separate: false } }]) {
    h.reader.index = next
    seen.push((await h.inUse()).body)
  }
  assert.deepEqual(seen, [{ separate: 'after-typo' }, { unverified: true }, { separate: 'after-typo' }, { unverified: true }, {}])
})

test('a change of role takes the answer away and gives it back without anything remembered', async () => {
  const h = await setup()
  h.reader.index = { status: 200, body: { separate: true, name: 'after-typo' } }
  assert.deepEqual((await h.inUse()).body, { separate: 'after-typo' })
  const become = (role: Role) => h.store.transaction(async (tx) => tx.put('staff', 'owner', { ...((await tx.get('staff', 'owner')) as StaffRecord), role }))

  await become('support')
  h.reader.index = { status: 503, body: {} }
  const questions = h.asked.length
  const demoted = await h.owner.get('/index')
  assert.deepEqual([demoted.status, demoted.body, h.asked.length], [200, {}, questions])

  await become('owner')
  assert.deepEqual((await h.owner.get('/index')).body, { unverified: true })
})

test('a deployment with no record source says nothing of an index', async () => {
  const h = await harness({})
  await h.addStaff('owner', 'owner')
  const answer = await (await h.signIn('owner')).get('/index')
  assert.deepEqual([answer.status, answer.body], [200, {}])
})

test('a binding that serves no records is not asked about an index, and nothing is unverified', async () => {
  const asked: string[] = []
  const binding = { fetch: async (incoming: Request) => { asked.push(new URL(incoming.url).pathname); throw new Error('unreachable') } }
  const h = await harness({ sources: bindingSources(binding, 'partners') })
  await h.addStaff('owner', 'owner')
  const answer = await (await h.signIn('owner')).get('/index')
  assert.deepEqual([answer.status, answer.body, asked], [200, {}, []])
})
