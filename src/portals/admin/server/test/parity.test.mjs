/** What parity.workerd.mjs holds the console's pages and counters to: what the WhatsApp Worker itself stored. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compare, truth, walk } from './parity-rules.mjs'

const offer = { price: 1 }
const stored = [
  { thread: { collection: { offers: [offer], invites: [{ state: 'accepted' }] }, proposal: { summary: 'x' } } },
  { thread: { collection: { offers: [], invites: [{ state: 'accepted' }] } } },
  { thread: { proposal: { summary: 'x' } } },
  { thread: { proposal: { summary: 'x' } } },
  { thread: {}, cleared: true },
  // A partner's own conversation is not a customer's, and no conversation is no one.
  { thread: { profile: { number: '9' } } },
  { thread: undefined },
]

test('what is stored says how many people and requests there are, and where each request stands', () => {
  assert.deepEqual(truth(stored), {
    people: 5, offers: 1, cleared: 1, requests: { offers_received: 1, sent: 1, awaiting_approval: 2 },
  })
})

test('an appointment says where its request stands', () => {
  const at = (stage) => truth([{ thread: { collection: { offers: [offer], appointment: { stage } } } }]).requests
  assert.deepEqual(
    ['review', 'waiting', 'confirmed', 'working', 'reported', 'complete', 'disputed'].map((s) => Object.keys(at(s))[0]),
    ['awaiting_approval', 'sent', 'coordinated', 'in_progress', 'in_progress', 'completed', 'stuck'],
  )
})

const T = 1_000_000
const request = (i, status, extra = {}) => ({ id: 'rq_' + i, userId: 'us_' + i, status, createdAt: T - i, offersCount: 0, ...extra })
const requests = [
  request(1, 'offers_received', { offersCount: 1 }), request(2, 'awaiting_partner'),
  request(3, 'awaiting_approval'), request(4, 'awaiting_approval'),
]
const people = [1, 2, 3, 4, 5].map((i) => ({ id: 'us_' + i, createdAt: T - i }))

/** A source read two at a time, by cursors that are positions. `spoil` changes a page before it is answered. */
const paged = (rows, { partial = false, spoil = (page) => page } = {}) => async (query) => {
  const chosen = query.filters?.status ? rows.filter((r) => r.status === query.filters.status) : rows
  const ordered = query.dir === 'asc' ? [...chosen].reverse() : chosen
  const at = Number(query.cursor ?? 0)
  const counts = {}
  for (const row of rows) if (row.status) counts[row.status] = (counts[row.status] ?? 0) + 1
  return spoil({
    rows: ordered.slice(at, at + query.pageSize),
    ...(partial ? { partial: true } : { total: chosen.length, ...(rows[0]?.status && { counts }) }),
    cursors: { ...(at + query.pageSize < ordered.length && { next: String(at + query.pageSize) }), ...(at && { prev: String(Math.max(0, at - query.pageSize)) }) },
  }, query)
}

const number = (value) => ({ state: 'ok', value })
const overview = () => ({
  figures: { requests: number(4), open: number(4), stuck: number(0), newUsers: number(5), activeUsers: number(4), offers: number(1) },
  statusMix: { state: 'ok', counts: [{ status: 'offers_received', count: 1 }, { status: 'awaiting_partner', count: 1 }, { status: 'awaiting_approval', count: 2 }] },
  daily: { state: 'ok', days: [{ count: 0 }, { count: 4 }] },
})

async function seen({ rows = requests, users = people, home = overview(), ...options } = {}) {
  const list = paged(rows, options)
  const byStatus = {}
  for (const status of new Set(rows.map((r) => r.status))) byStatus[status] = await walk(list, { pageSize: 2, filters: { status } })
  return {
    requests: await walk(list, { pageSize: 2 }), ascending: await walk(list, { pageSize: 2, dir: 'asc' }),
    users: await walk(paged(users, options), { pageSize: 2 }), byStatus, overview: home,
  }
}
const found = async (change, about = truth(stored)) => compare(about, await seen(change))
const says = async (change, word) => {
  const lines = await found(change)
  assert.ok(lines.some((line) => line.includes(word)), `${word}: ${lines.join(' | ') || 'nothing was found'}`)
}

test('pages are followed to the end and back', async () => {
  const read = await walk(paged(requests), { pageSize: 2 })
  assert.deepEqual([read.rows.map((r) => r.id), read.pages.length, read.back], [['rq_1', 'rq_2', 'rq_3', 'rq_4'], 2, ['rq_1', 'rq_2', 'rq_3', 'rq_4']])
})

test('a console that agrees with what is stored raises nothing', async () => assert.deepEqual(await found({}), []))

test('a record missing, one too many, or one twice is found', async () => {
  await says({ rows: requests.slice(1) }, 'requests stored')
  await says({ rows: [...requests, request(9, 'awaiting_approval')] }, 'requests stored')
  await says({ users: people.slice(1) }, 'people')
  await says({ rows: [...requests, requests[3]] }, 'twice')
})

test('a page that disagrees with its neighbours is found', async () => {
  await says({ spoil: (page, q) => (q.cursor && !q.filters ? { ...page, total: page.total + 1 } : page) }, 'total')
  await says({ spoil: (page, q) => (q.cursor && !q.filters ? { ...page, rows: [...page.rows].reverse() } : page) }, 'order')
  await says({ spoil: (page, q) => (q.cursor === '0' ? { ...page, rows: page.rows.slice(1) } : page) }, 'back')
  await says({ spoil: (page, q) => (q.dir === 'asc' && !q.cursor ? { ...page, rows: page.rows.slice(1) } : page) }, 'ascending')
})

test('counters that do not add up to the records are found', async () => {
  await says({ spoil: (page) => (page.counts ? { ...page, counts: { ...page.counts, awaiting_approval: 3 } } : page) }, 'counts')
  await says({ spoil: (page, q) => (q.filters ? { ...page, total: page.total + 1 } : page) }, 'filtered')
  for (const key of ['requests', 'open', 'stuck', 'newUsers', 'activeUsers', 'offers']) {
    const home = overview()
    home.figures[key] = number(home.figures[key].value + 1)
    await says({ home }, key)
  }
  const mix = overview()
  mix.statusMix.counts[0].count = 2
  await says({ home: mix }, 'statusMix')
  const daily = overview()
  daily.daily.days[1].count = 3
  await says({ home: daily }, 'daily')
})

test('a cleared request may stay only as cancelled, and no more than were cleared', async () => {
  const gone = (i) => request(i, 'cancelled')
  const home = (cancelled) => {
    const o = overview()
    o.figures.requests = number(4 + cancelled)
    o.figures.activeUsers = number(4 + cancelled)
    o.statusMix.counts.push({ status: 'cancelled', count: cancelled })
    o.daily.days[1].count = 4 + cancelled
    return o
  }
  assert.deepEqual(await found({ rows: [...requests, gone(5)], home: home(1) }), [])
  await says({ rows: [...requests, gone(5), gone(6)], home: home(2) }, 'cancelled')
})

test('a partial reading is compared page by page, and none of its counters may be given', async () => {
  const silent = () => {
    const o = overview()
    for (const key in o.figures) o.figures[key] = { state: 'partial' }
    o.statusMix = o.daily = { state: 'partial' }
    return o
  }
  assert.deepEqual(await found({ partial: true, home: silent() }), [])
  // Choosing by status is not counting: the filtered lists are held to the records all the same.
  await says({ partial: true, home: silent(), spoil: (page, q) => (q.filters ? { ...page, rows: page.rows.slice(1) } : page) }, 'filtered')
  await says({ partial: true }, 'partial')
})
