import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, type Overview, type Role, type Session } from '../../../../../shared/contracts/admin/index.js'
import type { Sources } from '../ports.js'
import { PRIVATE_TEXT } from './fake-data.js'
import { harness, MINUTE } from './harness.js'

const NOW = Date.UTC(2026, 0, 1, 9)
const answer = <T>(rows: T[], since = 0) => async () => ({ rows, asOf: NOW, since })
/** A phone number written the ways customers write one, a mail address and an offer link that carries its secret. */
const PHONES = ['0551234567', '055 123 4567', '+966-55-123-4567', '٠٥٥١٢٣٤٥٦٧', '۰۵۵۱۲۳۴۵۶۷', '(055) 123.4567']
const LINK = `https://tawallaha.example.test/q/${'a'.repeat(64)}/${'b'.repeat(32)}`
const LEAKY = `call ${PHONES.join(' or ')} mail someone@example.com open ${LINK} or ${'c'.repeat(32)}`
/** What the WhatsApp server keeps next to a request. None of it is in the contract, so none of it may come out. */
const HIDDEN = { token: PRIVATE_TEXT, recipient: PRIVATE_TEXT, history: [PRIVATE_TEXT], pending: PRIVATE_TEXT, contact: PRIVATE_TEXT, nonce: PRIVATE_TEXT, key: PRIVATE_TEXT, code: PRIVATE_TEXT }

const requests = Array.from({ length: 60 }, (_, i) => ({
  id: `rq_${String(i).padStart(2, '0')}`, status: i % 3 === 0 ? 'offers_received' as const : 'awaiting_partner' as const, userId: `us_${i % 4}`,
  createdAt: NOW - i * MINUTE, need: i === 7 ? LEAKY : `need ${i}`, costUsd: 1.5, ...HIDDEN,
}))
const full = (): Sources => ({
  requests: answer(requests),
  users: answer([{ id: 'us_0', name: 'Mohammed Fixture', phone: '+966551234567', language: 'ar', lastActiveAt: NOW, costUsd: 3, ...HIDDEN }]),
  partners: answer([{ id: 'pt_1', name: `Fixture ${PHONES[0]}`, city: 'Riyadh', services: ['plumbing'], available: true, ...HIDDEN }]),
  requestDetail: async (id: string) => (id === 'rq_07' ? {
    offers: [{ partnerName: 'Fixture Co', partnerKind: 'company' as const, price: 150, currency: 'SAR', kind: 'total', slot: `after ${PHONES[1]}`, at: NOW, ...HIDDEN }],
    contacts: [{ partnerName: 'Fixture Co', partnerKind: 'company' as const, status: 'delivered', ...HIDDEN }],
    errors: [], ...HIDDEN,
  } : {}),
})

async function setup(sources: Sources = full(), extra: Parameters<typeof harness>[0] = {}) {
  const h = await harness({ sources, ...extra })
  const signed = new Map<Role, Awaited<ReturnType<typeof h.signIn>>>()
  const as = async (role: Role) => {
    if (!signed.has(role)) {
      await h.addStaff(role, role)
      signed.set(role, await h.signIn(role))
    }
    return signed.get(role)!
  }
  return { ...h, as }
}

const clean = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const secret of [PRIVATE_TEXT, 'someone@example.com', 'a'.repeat(64), 'c'.repeat(32), '551234567', '55 123', '55-123', '123.4567', '٥٥١٢٣', '۵۵۱۲۳', 'Mohammed'])
    assert.ok(!text.includes(secret), `leaked ${secret}: ${text.slice(0, 400)}`)
}

test('lists are filtered, sorted and paged on the server', async () => {
  const h = await setup()
  const owner = await h.as('owner')
  const first = (await owner.post('/list/requests', { sort: 'createdAt', dir: 'desc' })).body
  assert.deepEqual([first.total, first.page, first.pageSize, first.rows.length, first.rows[0].id], [60, 1, 25, 25, 'rq_00'])
  const last = (await owner.post('/list/requests', { sort: 'createdAt', dir: 'desc', page: 3 })).body
  assert.deepEqual([last.rows.length, last.rows.at(-1).id], [10, 'rq_59'])
  assert.equal((await owner.post('/list/requests', { pageSize: 5000 })).body.pageSize, 200)
  assert.equal((await owner.post('/list/requests', { filters: { status: 'offers_received' } })).body.total, 20)
  assert.equal((await owner.post('/list/requests', { q: 'need 59' })).body.total, 1)
  assert.equal((await owner.post('/list/requests', { from: NOW - 4 * MINUTE, to: NOW + 1 })).body.total, 5)
})

test('only contract fields leave, with identity masked and free text scrubbed', async () => {
  const h = await setup()
  const owner = await h.as('owner')
  for (const resource of ['requests', 'users', 'partners']) clean((await owner.post(`/list/${resource}`, { pageSize: 200 })).body)
  clean((await owner.get('/requests/rq_07')).body)
  const user = (await owner.post('/list/users')).body.rows[0]
  assert.deepEqual([user.name, user.phone], [undefined, '•••67'])
  // Search runs on what is published, so it cannot be used to test for a hidden value.
  for (const q of ['551234567', 'someone@', PRIVATE_TEXT]) assert.equal((await owner.post('/list/requests', { q })).body.total, 0, q)
  assert.equal((await owner.post('/list/users', { q: 'Mohammed' })).body.total, 0)
})

test('what a source does not provide stays absent: no zero, no blank', async () => {
  const h = await setup({ requests: answer([{ id: 'rq_1', status: 'new' }, { id: 'rq_2', status: 'new', city: null }] as any[], NOW) })
  const page = (await (await h.as('owner')).post('/list/requests')).body
  assert.deepEqual(page.rows, [{ id: 'rq_1', status: 'new' }, { id: 'rq_2', status: 'new' }])
  assert.deepEqual(page.fields, ['id', 'status'])
  assert.deepEqual([page.since, page.asOf], [NOW, NOW])
})

test('each resource opens only to its own permission, and hidden parts are not read or sent', async () => {
  let reads = 0
  const counted = full()
  const usersSource = counted.users as () => ReturnType<Extract<Sources['users'], Function>>
  counted.users = () => (reads++, usersSource())
  const h = await setup(counted)

  const finance = await h.as('finance')
  for (const path of ['requests', 'users', 'partners']) assert.equal((await finance.post(`/list/${path}`)).status, 403, path)
  assert.equal((await finance.get('/requests/rq_07')).status, 403)
  assert.equal(reads, 0)

  const support = await h.as('support')
  assert.equal((await support.post('/list/partners')).status, 403)
  const detail = (await support.get('/requests/rq_07')).body
  assert.deepEqual([detail.offers[0].price, detail.offers[0].partnerName, detail.contacts[0].partnerName], [150, undefined, undefined])
  assert.equal((await support.post('/list/users')).body.rows[0].costUsd, undefined)
  assert.equal((await support.post('/list/requests')).body.rows[0].costUsd, undefined)

  const manager = await h.as('partner_manager')
  assert.equal((await manager.post('/list/users')).status, 403)
  const rows = (await manager.post('/list/requests', { filters: { userId: 'us_1' } })).body
  assert.deepEqual(rows, { error: 'forbidden' })
  assert.equal((await manager.post('/list/requests', { q: 'us_1' })).body.total, 0)
  assert.equal((await manager.get('/requests/rq_07')).body.userId, undefined)

  const owner = await h.as('owner')
  assert.equal((await owner.post('/list/requests', { filters: { userId: 'us_1' } })).body.total, 15)
  assert.equal((await owner.get('/requests/rq_07')).body.offers[0].partnerName, 'Fixture Co')
})

test('a missing or broken source says so and sends neither rows nor a total', async () => {
  const bad: [string, Sources, string][] = [
    ['absent', {}, 'not_connected'],
    ['throwing', { requests: async () => { throw new Error('fixture') } }, 'unavailable'],
    ['hanging', { requests: () => new Promise(() => {}) }, 'unavailable'],
    ['not a list', { requests: async () => ({ rows: 'none' }) as any }, 'unavailable'],
    ['no id', { requests: answer([{ status: 'new' }] as any[]) }, 'unavailable'],
    ['unknown status', { requests: answer([{ id: 'rq_1', status: 'lost' }] as any[]) }, 'unavailable'],
    ['text for a number', { requests: answer([{ id: 'rq_1', status: 'new', createdAt: 'today' }] as any[]) }, 'unavailable'],
    ['duplicate id', { requests: answer([{ id: 'rq_1', status: 'new' }, { id: 'rq_1', status: 'new' }] as any[]) }, 'unavailable'],
    ['phone as id', { requests: answer([{ id: '966551234567', status: 'new' }] as any[]) }, 'unavailable'],
    ['chat name as id', { requests: answer([{ id: 'rq_1', status: 'new', userId: '1/2/966551234567' }] as any[]) }, 'unavailable'],
  ]
  for (const [name, sources, error] of bad) {
    const h = await setup(sources, { sourceTimeoutMs: 20 })
    const owner = await h.as('owner')
    for (const reply of [await owner.post('/list/requests'), await owner.get('/requests/rq_1')]) {
      assert.deepEqual([reply.status, reply.body], [503, { error }], name)
    }
  }
  const h = await setup({ requests: answer([] as any[]) })
  const empty = (await (await h.as('owner')).post('/list/requests')).body
  assert.deepEqual([empty.total, empty.rows, empty.since], [0, [], 0])
})

test('request details: unknown id, and a detail source that is missing or broken', async () => {
  const h = await setup()
  const owner = await h.as('owner')
  assert.equal((await owner.get('/requests/rq_99')).status, 404)
  assert.equal((await owner.get('/requests/%E0%A4%A')).status, 404)
  const bare = (await owner.get('/requests/rq_01')).body
  // Connected, and it holds nothing extra for this request: each section is unknown, not empty.
  assert.deepEqual([bare.detail, 'offers' in bare, 'errors' in bare], [undefined, false, false])
  assert.deepEqual((await owner.get('/requests/rq_07')).body.errors, [])
  for (const [requestDetail, state] of [[undefined, 'not_connected'], [async () => { throw new Error('fixture') }, 'failed'], [async () => ({ offers: [{ price: 'free' }] }) as any, 'failed']] as const) {
    const other = await setup({ ...full(), requestDetail })
    const reply = await (await other.as('owner')).get('/requests/rq_07')
    assert.deepEqual([reply.status, reply.body.id, reply.body.detail, 'offers' in reply.body], [200, 'rq_07', state, false])
  }
})

test('the session and the overview cards say which screens have nothing behind them', async () => {
  const h = await setup({ partners: full().partners })
  const owner = await h.as('owner')
  const session = (await owner.get('/session')).body as Session
  assert.deepEqual(session.unavailable, {
    requests: 'not_connected', urgent: 'not_connected', users: 'not_connected', ai: 'not_built', comms: 'not_built', finance: 'not_built',
    support: 'not_built', system: 'not_built', coverage: 'not_built', recordActions: 'not_built', reveal: 'not_built',
  })
  const links = ((await owner.get('/snapshot')).body as Overview).links
  assert.deepEqual([links.requests, links.urgent, links.users, links.partners, links.finance], ['not_connected', 'not_connected', 'not_connected', 'open', 'not_built'])
})

test('a live-only source, as WhatsApp is, gives current counts and no invented history', async () => {
  const live: Sources = {
    requests: answer([{ id: 'rq_1', status: 'awaiting_partner' }, { id: 'rq_2', status: 'stuck' }], NOW),
    users: answer([{ id: 'us_1', lastActiveAt: NOW }], NOW),
    partners: answer([{ id: 'pt_1', name: 'Fixture', available: true }], NOW),
  }
  const h = await setup(live)
  const figures = ((await (await h.as('owner')).get('/snapshot')).body as Overview).figures
  assert.deepEqual([figures.open, figures.stuck, figures.partners].map((f) => f.state === 'ok' && f.value), [2, 1, 1])
  assert.deepEqual([figures.availablePartners.state, figures.requests.state, figures.completed.state, figures.newUsers.state, figures.responseMs.state],
    ['not_provided', 'uncovered', 'uncovered', 'uncovered', 'uncovered'])
})

test('a field a source never fills is reported as not provided, not counted as nothing', async () => {
  const at = NOW - MINUTE
  const h = await setup({
    requests: answer([{ id: 'rq_1', status: 'completed', createdAt: at, userId: 'us_1' }, { id: 'rq_2', status: 'new', createdAt: at }]),
    users: answer([{ id: 'us_1' }]),
  })
  const o = (await (await h.as('owner')).get('/snapshot')).body as Overview
  for (const key of ['completed', 'completionMs', 'responseMs', 'offers', 'activeUsers', 'conversations', 'newUsers'] as const)
    assert.equal(o.figures[key].state, 'not_provided', key)
  assert.deepEqual(o.figures.requests, { state: 'ok', value: 2, previous: 0 })
  assert.deepEqual(o.down.map((d) => d.source), ['partners', 'ratings', 'costs'])

  const undated = await setup({ requests: answer([{ id: 'rq_1', status: 'new' }]) })
  const u = (await (await undated.as('owner')).get('/snapshot')).body as Overview
  assert.deepEqual([u.figures.open.state, u.figures.requests.state, u.daily.state, u.statusMix.state], ['ok', 'not_provided', 'not_provided', 'not_provided'])
})

test('an unattended request screen does not keep a session, however often it refreshes', async () => {
  const h = await setup()
  const owner = await h.as('owner')
  for (let minutes = 10; minutes <= 20; minutes += 10) {
    h.clock.now += 10 * MINUTE
    assert.equal((await owner.post('/list/requests')).status, 200)
    assert.equal((await owner.get('/requests/rq_07')).status, 200)
  }
  h.clock.now += 11 * MINUTE
  assert.equal((await owner.post('/list/requests')).status, 401)
})

test('a filter or period on something no record has is refused, never answered with an empty list', async () => {
  const h = await setup({ requests: answer([{ id: 'rq_1', status: 'new' }, { id: 'rq_2', status: 'completed', createdAt: NOW }]), users: answer([] as any[]) })
  const owner = await h.as('owner')
  const refused: [string, object][] = [
    ['a field nothing has', { filters: { city: 'Riyadh' } }],
    ['a filter the server cannot work out', { filters: { responsive: 'no' } }],
    ['a period, when a record has no date', { from: NOW - 1, to: NOW + 1 }],
    ['a completion period, when a completion has no date', { from: NOW - 1, to: NOW + 1, timeField: 'completedAt' }],
  ]
  for (const [name, query] of refused) {
    const reply = await owner.post('/list/requests', query)
    assert.deepEqual([reply.status, reply.body], [422, { error: 'not_provided' }], name)
  }
  // The order of a list changes nothing it claims, so an unknown sort field is simply not applied.
  assert.equal((await owner.post('/list/requests', { sort: 'firstResponseMs' })).body.total, 2)
  // With no records at all, nothing matching is the truth.
  assert.equal((await owner.post('/list/users', { filters: { status: 'blocked' } })).body.total, 0)
})

test('the yes-or-no filters the screens use are worked out from the fields that answer them', async () => {
  const h = await setup({
    requests: answer([{ id: 'rq_1', status: 'new', offersCount: 2 }, { id: 'rq_2', status: 'new', offersCount: 0 }]),
    users: answer([{ id: 'us_1', abuseFlags: 1, complaints: 0 }, { id: 'us_2', abuseFlags: 0, complaints: 3 }]),
  })
  const owner = await h.as('owner')
  const ids = async (resource: string, filters: object) => (await owner.post(`/list/${resource}`, { filters })).body.rows.map((r: any) => r.id)
  assert.deepEqual(await ids('requests', { hasOffers: 'yes' }), ['rq_1'])
  assert.deepEqual(await ids('users', { abusive: 'yes' }), ['us_1'])
  assert.deepEqual(await ids('users', { complained: 'yes' }), ['us_2'])
})

test('the requests list carries the number of records in each status, whatever is filtered or paged', async () => {
  const h = await setup({
    requests: answer([{ id: 'rq_1', status: 'new' }, { id: 'rq_2', status: 'new' }, { id: 'rq_3', status: 'completed' }]),
    users: answer([{ id: 'us_1' }]),
  })
  const owner = await h.as('owner')
  const page = (await owner.post('/list/requests', { filters: { status: 'completed' }, pageSize: 1 })).body
  assert.deepEqual([page.total, page.counts], [1, { new: 2, completed: 1 }])
  assert.equal((await owner.post('/list/users')).body.counts, undefined)
})

test('a person\'s name never leaves, and a partner\'s only when the source says it is a company', async () => {
  const detail = {
    contacts: [{ partnerName: 'Shop Co', partnerKind: 'company' }, { partnerName: 'Person Fixture', partnerKind: 'individual' }, { partnerName: 'Unsaid Fixture' }],
    offers: [{ partnerName: 'Person Fixture', partnerKind: 'individual', price: 1, currency: 'SAR' }, { partnerName: 'Shop Co', partnerKind: 'company', price: 2, currency: 'SAR' }],
  }
  const h = await setup({
    requests: answer([{ id: 'rq_1', status: 'new' }]),
    users: answer([{ id: 'us_1', name: 'Person Fixture', city: 'Riyadh' }]),
    partners: answer([
      { id: 'pt_1', name: 'Shop Co', kind: 'company' },
      { id: 'pt_2', name: 'Person Fixture', kind: 'individual' },
      { id: 'pt_3', name: 'Unsaid Fixture' },
    ] as any[]),
    requestDetail: async () => detail as any,
  })
  const owner = await h.as('owner')
  const users = (await owner.post('/list/users')).body
  assert.deepEqual([users.rows, users.fields], [[{ id: 'us_1', city: 'Riyadh' }], ['id', 'city']])
  const partners = (await owner.post('/list/partners')).body
  assert.deepEqual(partners.rows.map((p: any) => [p.id, p.name]), [['pt_1', 'Shop Co'], ['pt_2', undefined], ['pt_3', undefined]])
  const request = (await owner.get('/requests/rq_1')).body
  assert.deepEqual(request.contacts.map((c: any) => c.partnerName), ['Shop Co', undefined, undefined])
  assert.deepEqual(request.offers.map((o: any) => o.partnerName), [undefined, 'Shop Co'])
  // A hidden name is not there to be searched or guessed at.
  for (const resource of ['users', 'partners']) assert.equal((await owner.post(`/list/${resource}`, { q: 'Fixture' })).body.total, 0, resource)
})

test('a source that reads only part of its records says so on the list, and gives no count by status', async () => {
  const part = <T>(rows: T[]) => async () => ({ rows, asOf: NOW, since: NOW, partial: true })
  const h = await setup({ requests: part([{ id: 'rq_1', status: 'new' as const }]), partners: part([{ id: 'pt_1' }]), users: answer([{ id: 'us_1' }]) })
  const owner = await h.as('owner')
  const partners = (await owner.post('/list/partners')).body
  assert.deepEqual([partners.partial, partners.total], [true, 1])
  const requests = (await owner.post('/list/requests')).body
  assert.deepEqual([requests.partial, requests.counts], [true, undefined])
  assert.equal((await owner.post('/list/users')).body.partial, undefined)
})

test('a partial mark that is not a yes or no rejects the source', async () => {
  const h = await setup({ partners: async () => ({ rows: [{ id: 'pt_1' }], asOf: NOW, since: 0, partial: 'no' as never }) })
  assert.equal((await (await h.as('owner')).post('/list/partners')).status, 503)
})

test('a source with no producer yet reads as not connected on the list, the request and the overview', async () => {
  const silent = async () => { throw new ApiError('not_connected') }
  const h = await setup({ requests: silent, users: answer([{ id: 'us_1' }]) })
  const owner = await h.as('owner')
  for (const [path, body] of [['/list/requests', {}], ['/requests/rq_1', undefined]] as const) {
    const reply = body ? await owner.post(path, body) : await owner.get(path)
    assert.deepEqual([reply.status, reply.body], [503, { error: 'not_connected' }], path)
  }
  const overview = (await owner.get('/snapshot')).body as Overview
  assert.deepEqual(overview.figures.requests, { state: 'not_connected' })
  assert.ok(overview.down.some((d) => d.source === 'requests' && d.reason === 'not_connected'))
  assert.ok(!overview.down.some((d) => d.source === 'users'))
})
