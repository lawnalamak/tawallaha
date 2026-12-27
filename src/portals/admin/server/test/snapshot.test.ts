import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REQUEST_STATUSES, type AiCall, type Cost, type Overview, type RequestRow, type ServiceRequest } from '../../../../../shared/contracts/admin/index.js'
import { DemoAdminApi } from '../../src/api/demo.js'
import type { OverviewSources, SourceData } from '../ports.js'
import { fakeRecords, fakeSources, PRIVATE_TEXT } from './fake-data.js'
import { harness, HOUR, MINUTE, ORIGIN } from './harness.js'

const utc = (month: number, day: number, hour = 0) => Date.UTC(month > 10 ? 2025 : 2026, month - 1, day, hour)
/** The harness clock is 1 January 2026, 12:00 in Riyadh: the day began at 21:00 UTC the evening before. */
const TODAY = utc(12, 31, 21)

type Listed = () => Promise<SourceData<RequestRow>>

async function setup(sources?: OverviewSources, extra: Parameters<typeof harness>[0] = {}) {
  const h = await harness({ sources, ...extra })
  for (const [id, role] of [['owner', 'owner'], ['finance', 'finance'], ['support', 'support']] as const) await h.addStaff(id, role)
  const signed = new Map<string, Awaited<ReturnType<typeof h.signIn>>>()
  const as = async (id: string) => signed.get(id) ?? signed.set(id, await h.signIn(id)).get(id)!
  const read = async (id: string, query = '') => {
    const reply = await (await as(id)).get(`/snapshot${query}`)
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body as Overview
  }
  return { ...h, as, read }
}

const value = (o: Overview, key: keyof Overview['figures']) => {
  const figure = o.figures[key]
  assert.equal(figure.state, 'ok', `${key}: ${figure.state}`)
  return figure as { state: 'ok'; value: number | null; previous: number | null }
}

/** Records on known days, so every period has one right answer. */
function dated(): OverviewSources {
  const at = { a: utc(12, 31, 22), b: utc(1, 1, 8), c: utc(12, 31, 20), d: utc(12, 28, 10), e: utc(12, 20, 10), f: utc(11, 15, 10) }
  const request = (id: keyof typeof at, user: string, status: ServiceRequest['status']) => ({
    ...fakeRecords(at[id]).requests[0]!, id: `R-${id}`, userId: `U-${user}`, createdAt: at[id], status,
    completedAt: status === 'completed' ? at[id] + HOUR : undefined,
  })
  const answer = <T>(rows: T[]) => async () => ({ rows, asOf: utc(1, 1, 8), since: 0 })
  return {
    requests: answer([request('a', '1', 'new'), request('b', '1', 'completed'), request('c', '2', 'cancelled'), request('d', '3', 'stuck'), request('e', '3', 'completed'), request('f', '4', 'new')]),
    users: answer([at.a, at.c, at.e, at.f].map((createdAt, i) => ({ ...fakeRecords(0).users[0]!, id: `U-${i + 1}`, createdAt }))),
    partners: answer(fakeRecords(0).partners),
    aiCalls: answer([{ at: at.b, userRating: 4 }, { at: at.c, userRating: 2 }] as AiCall[]),
    costs: answer([[at.b, 10], [at.c, 5], [at.d, 2], [at.e, 1], [at.f, 100]].map(([when, amountUsd]) => ({ ...fakeRecords(0).costs[0]!, at: when!, amountUsd: amountUsd! }))),
  }
}

test('each period is counted on the server, on Riyadh days, against the equal period before it', async () => {
  const h = await setup(dated())
  // query, period start, then [now, before] for requests and new users, then cost of the period and satisfaction.
  const cases = [
    ['', TODAY, [2, 0], [1, 0], 10, 4],
    ['?preset=yesterday', utc(12, 30, 21), [1, 0], [1, 0], 5, 2],
    ['?preset=week', utc(12, 25, 21), [4, 1], [2, 1], 17, 3],
    ['?preset=month', utc(12, 2, 21), [5, 1], [3, 1], 18, 3],
    ['?preset=custom&from=2025-12-28&to=2025-12-31', utc(12, 27, 21), [2, 0], [1, 0], 7, 2],
    ['?preset=custom&from=2025-12-20&to=2025-12-20', utc(12, 19, 21), [1, 0], [1, 0], 1, null],
  ] as const
  for (const [query, from, requests, users, cost, satisfaction] of cases) {
    const o = await h.read('owner', query)
    assert.equal(o.period.from, from, query)
    assert.equal(o.previous.to - o.previous.from, o.period.to - o.period.from, query)
    assert.deepEqual([value(o, 'requests').value, value(o, 'requests').previous], requests, query)
    assert.deepEqual([value(o, 'newUsers').value, value(o, 'newUsers').previous], users, query)
    assert.equal(value(o, 'cost').value, cost, query)
    assert.equal(value(o, 'satisfaction').value, satisfaction, query)
    assert.equal(o.statusMix.state === 'ok' && o.statusMix.counts.reduce((a, c) => a + c.count, 0), requests[0], query)
    // The right-now figures and the fixed cost cards do not move with the period.
    assert.deepEqual(['open', 'stuck', 'partners', 'availablePartners', 'costToday', 'costMonth'].map((k) => value(o, k as 'open').value), [3, 1, 5, 2, 10, 18], query)
  }
  const today = await h.read('owner')
  assert.equal(today.daily.state, 'ok')
  const days = today.daily.state === 'ok' ? today.daily.days : []
  assert.deepEqual([days.length, days.at(-1)!.day, days.at(-1)!.count, days.at(-2)!.day, days.at(-2)!.count], [14, '2026-01-01', 2, '2025-12-31', 1])
})

test('a period that cannot be read is refused', async () => {
  const h = await setup(dated())
  const owner = await h.as('owner')
  for (const query of ['preset=year', 'preset=custom', 'preset=custom&from=2025-12-01', 'preset=custom&from=2025-12-05&to=2025-12-01',
    'preset=custom&from=2026-02-30&to=2026-03-01', 'preset=custom&from=2020-01-01&to=2025-12-31', 'preset=custom&from=1766000000000&to=2025-12-31'])
    assert.equal((await owner.get(`/snapshot?${query}`)).status, 400, query)
})

/** Every string that may appear in a reply. Anything else is an identifier or free text. */
const WORDS = new Set<string>([...REQUEST_STATUSES, 'ok', 'forbidden', 'not_connected', 'failed', 'uncovered', 'empty', 'open', 'not_built', 'requests', 'users', 'partners', 'ratings', 'costs'])
function assertOnlyNumbers(node: unknown, path = '$') {
  if (typeof node === 'string') assert.ok(WORDS.has(node) || /^\d{4}-\d{2}-\d{2}$/.test(node), `${path} = ${node}`)
  else if (Array.isArray(node)) node.forEach((item, i) => assertOnlyNumbers(item, `${path}[${i}]`))
  else if (node && typeof node === 'object') for (const [key, item] of Object.entries(node)) {
    assert.doesNotMatch(key, /^(id|userId|requestId|partnerId|city|category|name|phone|need|rows)$/, path)
    assertOnlyNumbers(item, `${path}.${key}`)
  }
}

test('owner, finance and support get the same counts, and no rows, identifiers or free text', async () => {
  const h = await setup(fakeSources(() => utc(1, 1, 8)))
  const [owner, finance, support] = [await h.read('owner'), await h.read('finance'), await h.read('support')]
  for (const o of [owner, finance, support]) {
    assertOnlyNumbers(o)
    for (const secret of [PRIVATE_TEXT, 'Riyadh', 'plumbing', 'R-1', 'U-1', 'P-1', 'fixture']) assert.ok(!JSON.stringify(o).includes(secret), secret)
    assert.deepEqual(['open', 'requests', 'newUsers', 'activeUsers', 'partners', 'satisfaction'].map((k) => value(o, k as 'open').value), [2, 3, 2, 3, 5, 4])
  }
  for (const key of ['cost', 'costToday', 'costMonth'] as const) {
    assert.equal(value(owner, key).value, 12.5)
    assert.equal(value(finance, key).value, 12.5)
    assert.deepEqual(support.figures[key], { state: 'forbidden' })
  }
})

test('each card link says whether its list can be opened, as the routes themselves answer', async () => {
  const h = await setup(fakeSources(() => utc(1, 1, 8)))
  const expected = {
    owner: { requests: 'open', urgent: 'open', users: 'open', partners: 'open', finance: 'not_built', ai: 'not_built' },
    finance: { requests: 'forbidden', urgent: 'forbidden', users: 'forbidden', partners: 'forbidden', finance: 'not_built', ai: 'forbidden' },
    support: { requests: 'open', urgent: 'open', users: 'open', partners: 'forbidden', finance: 'forbidden', ai: 'forbidden' },
  } as const
  for (const [account, links] of Object.entries(expected)) {
    assert.deepEqual((await h.read(account)).links, links, account)
    const c = await h.as(account)
    for (const list of ['requests', 'users', 'partners'] as const)
      assert.equal((await c.post(`/list/${list}`)).status, links[list] === 'forbidden' ? 403 : 200, `${account} ${list}`)
  }
})

test('no source, a failed source, an empty one and a short history are different answers', async () => {
  const nothing = await (await setup()).read('owner')
  for (const figure of Object.values(nothing.figures)) assert.deepEqual(figure, { state: 'not_connected' })
  assert.deepEqual(nothing.down.map((d) => `${d.source}:${d.reason}`), ['requests', 'users', 'partners', 'ratings', 'costs'].map((s) => `${s}:not_connected`))
  assert.deepEqual([nothing.daily, nothing.statusMix, nothing.asOf], [{ state: 'not_connected' }, { state: 'not_connected' }, null])

  const empty = await (await setup(fakeSources(() => utc(1, 1, 8), { empty: true }))).read('owner')
  for (const figure of Object.values(empty.figures)) assert.deepEqual(figure, { state: 'empty' })
  assert.deepEqual(empty.down, [])

  // History that starts yesterday morning covers today, but neither the day before it nor a week.
  const good = fakeSources(() => utc(1, 1, 8))
  const short = await setup({ ...good, requests: async () => ({ ...(await (good.requests as Listed)()), since: utc(12, 31, 0) }) })
  const today = await short.read('owner')
  assert.deepEqual([value(today, 'requests').value, value(today, 'requests').previous], [3, null])
  const week = await short.read('owner', '?preset=week')
  assert.deepEqual(week.figures.requests, { state: 'uncovered' })
  assert.equal(value(week, 'open').value, 2)
  assert.deepEqual(week.daily.state === 'ok' && week.daily.days.map((d) => d.day), ['2026-01-01'])
})

test('a source that throws, hangs or sends the wrong thing fails alone and leaks nothing', async () => {
  const good = fakeSources(() => utc(1, 1, 8))
  const records = fakeRecords(utc(1, 1, 8))
  const answer = (rows: unknown[]) => (async () => ({ rows, asOf: 1, since: 0 })) as never
  const broken: OverviewSources[] = [
    { requests: async () => { throw new Error(PRIVATE_TEXT) } },
    { requests: () => new Promise(() => {}) },
    { requests: async () => ({ rows: 'nope', asOf: 1, since: 0 }) as never },
    // Free text where a number or a known word belongs would otherwise be added into a figure or echoed back.
    { requests: answer([{ ...records.requests[0], offersCount: PRIVATE_TEXT }]) },
    { requests: answer([{ ...records.requests[0], status: PRIVATE_TEXT }]) },
    { requests: answer([{ ...records.requests[0], firstResponseMs: PRIVATE_TEXT }]) },
    { requests: answer([{ ...records.requests[0], createdAt: '1' }]) },
  ]
  for (const [i, sources] of broken.entries()) {
    const h = await setup({ ...good, ...sources }, { sourceTimeoutMs: 20 })
    const o = await h.read('owner')
    assert.deepEqual([o.figures.requests, o.figures.open], [{ state: 'failed' }, { state: 'failed' }], `case ${i}`)
    assert.equal(value(o, 'partners').value, 5, `case ${i}`)
    assert.ok(!JSON.stringify(o).includes(PRIVATE_TEXT), `case ${i}`)
    assert.equal(h.errors.length, 1, `case ${i}`)
  }
  const costs = await (await setup({ ...good, costs: answer([{ ...records.costs[0], amountUsd: '12' }]) })).read('owner')
  assert.deepEqual(costs.figures.cost, { state: 'failed' })
})

test('records the list screen would refuse are not counted either', async () => {
  const good = fakeSources(() => utc(1, 1, 8))
  const records = fakeRecords(utc(1, 1, 8))
  const answer = (rows: unknown[]) => (async () => ({ rows, asOf: 1, since: 0 })) as never
  const [request, user, partner] = [records.requests[0]!, records.users[0]!, records.partners[0]!]
  const cases: [OverviewSources, 'requests' | 'newUsers' | 'partners'][] = [
    // The same record twice would be counted twice.
    [{ requests: answer([request, request]) }, 'requests'],
    [{ users: answer([user, user]) }, 'newUsers'],
    [{ partners: answer([partner, partner]) }, 'partners'],
    [{ requests: answer([{ ...request, id: undefined }]) }, 'requests'],
    [{ users: answer([{ ...user, id: '966500000000' }]) }, 'newUsers'],
    [{ partners: answer([{ ...partner, rating: 'high' }]) }, 'partners'],
  ]
  for (const [i, [sources, figure]] of cases.entries()) {
    const o = await (await setup({ ...good, ...sources })).read('owner')
    assert.deepEqual(o.figures[figure], { state: 'failed' }, `case ${i}`)
  }
})

test('a source the role may not count is never read', async () => {
  const read: string[] = []
  const good = fakeSources(() => utc(1, 1, 8))
  const spy = Object.fromEntries(Object.entries(good).map(([name, source]) => [name, () => (read.push(name), (source as () => unknown)())])) as OverviewSources
  const h = await setup(spy)
  await h.read('support')
  assert.deepEqual(read.sort(), ['aiCalls', 'partners', 'requests', 'users'])
})

test('no session, an ended one, another origin or no overview permission reads nothing', async () => {
  let reads = 0
  const h = await setup({ requests: async () => (reads++, { rows: [], asOf: 1, since: 0 }) })
  await h.addStaff('quality', 'quality')
  await h.store.transaction((tx) => tx.put('roles', 'quality', { permissions: ['requests.view'] }))
  assert.equal((await (await h.as('quality')).get('/snapshot')).status, 403)
  assert.equal((await h.client().get('/snapshot')).status, 401)
  const owner = await h.as('owner')
  assert.equal((await owner.get('/snapshot', { origin: 'https://evil.example' })).status, 403)
  // Automatic reads do not keep the session alive.
  h.clock.now += 29 * MINUTE
  assert.equal((await owner.get('/snapshot?preset=week')).status, 200)
  h.clock.now += MINUTE
  assert.equal((await owner.get('/snapshot?preset=week')).status, 401)
  assert.equal(reads, 1)
})

test('a server labelled actual refuses demo cost rows', async () => {
  const h = await setup(fakeSources(() => utc(1, 1, 8)), { basis: 'actual', origin: ORIGIN })
  const o = await h.read('owner')
  assert.deepEqual(o.figures.cost, { state: 'failed' })
  assert.equal(value(o, 'requests').value, 3)
})

test('the demo console and the server count the same records the same way', async () => {
  const now = utc(1, 1, 9)
  const demo = new DemoAdminApi({ now: () => now, size: { users: 120, partners: 30, requests: 900 } })
  demo.demoSignIn('owner')
  const answer = <T>(rows: T[]) => async () => ({ rows, asOf: now, since: 0 })
  const h = await setup({ requests: answer(demo.db.requests), users: answer(demo.db.users), partners: answer(demo.db.partners), aiCalls: answer(demo.db.aiCalls), costs: answer(demo.db.costs as Cost[]) }, { now: () => now, basis: 'demo' })
  // The harness clock is frozen here, so sign-in codes are used once: one account, several reads.
  const owner = await h.client()
  const login = await owner.post('/auth/login', { email: h.emailOf('owner'), password: 'fixture horse battery' })
  assert.equal((await owner.post('/auth/verify', { challengeId: login.body.challengeId, code: await h.code('owner', now) })).status, 200)
  for (const preset of ['today', 'yesterday', 'week', 'month'] as const) {
    const server = (await owner.get(`/snapshot?preset=${preset}`)).body as Overview
    const shown = await demo.overview({ preset })
    assert.deepEqual(server.figures, shown.figures, preset)
    assert.deepEqual([server.period, server.daily, server.statusMix], [shown.period, shown.daily, shown.statusMix], preset)
    const total = async (extra: object) => (await demo.list('requests', { ...shown.period, ...extra })).total
    assert.equal(value(server, 'requests').value, await total({}), preset)
    assert.equal(value(server, 'completed').value, await total({ timeField: 'completedAt' }), preset)
    assert.equal(value(server, 'cancelled').value, await total({ filters: { status: 'cancelled' } }), preset)
    assert.equal(value(server, 'newUsers').value, (await demo.list('users', shown.period)).total, preset)
  }
})

test('a source that reads only part of its records gives no figure: a count of the part is not the count', async () => {
  const part = <T>(rows: T[]) => async () => ({ rows, asOf: utc(1, 1, 8), since: 0, partial: true })
  for (const partners of [fakeRecords(0).partners, []]) {
    const o = await (await setup({ ...dated(), partners: part(partners) })).read('owner')
    for (const key of ['partners', 'availablePartners'] as const) assert.deepEqual(o.figures[key], { state: 'partial' }, `${key} of ${partners.length}`)
    assert.equal(o.figures.open.state, 'ok')
    assert.deepEqual(o.down, [])
  }
  const o = await (await setup({ requests: part(fakeRecords(utc(1, 1, 8)).requests) })).read('owner')
  assert.deepEqual([o.figures.requests, o.daily, o.statusMix], [{ state: 'partial' }, { state: 'partial' }, { state: 'partial' }])
})

test('a partial mark that is not a yes or no fails the source', async () => {
  const h = await setup({ partners: async () => ({ rows: [], asOf: 1, since: 0, partial: 1 as never }) })
  assert.deepEqual((await h.read('owner')).figures.partners, { state: 'failed' })
})
