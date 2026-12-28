import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildOverview, linkStates, overviewWindows, REQUEST_STATUSES,
  type OverviewInput, type OverviewQuery,
} from '../../../../../shared/contracts/admin/index.js'
import { letters, NOW, setup, T } from './index-harness.js'

const DAY = 86_400_000
const rq = (n: number) => `rq_${letters(n)}`
const us = (n: number) => `us_${letters(n)}`
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
const links = linkStates([], () => 'open')
const queries: OverviewQuery[] = [
  { preset: 'today' }, { preset: 'yesterday' }, { preset: 'week' }, { preset: 'month' },
  { preset: 'custom', from: '2026-10-20', to: '2026-11-25' },
]

/** A spread of seventy days with every status, several people and gaps in some fields. */
function records(bare: boolean) {
  return range(0, 700).map((n) => {
    const createdAt = NOW - 70 * DAY + Math.floor((n * 70 * DAY) / 700)
    const status = REQUEST_STATUSES[n % REQUEST_STATUSES.length]!
    return {
      type: 'upsert', resource: 'requests', version: T,
      record: {
        id: rq(n), status,
        ...(!(bare && n % 97 === 0) && { createdAt }),
        ...(!(bare && n % 89 === 0) && { userId: us(n % 23), offersCount: n % 4 }),
        ...(n % 3 === 0 && { firstResponseMs: 1000 + n }),
        ...(status === 'completed' && { completedAt: Math.min(createdAt + (n % 9) * DAY, T) }),
      },
    }
  })
}
const people = range(0, 40).map((n) => ({
  type: 'upsert', resource: 'users', version: T, record: { id: us(n), createdAt: NOW - n * 2 * DAY },
}))
const absent = { state: 'not_connected' } as const

async function both(h: ReturnType<typeof setup>, query: OverviewQuery) {
  const windows = overviewWindows(query, NOW)
  const input = { partners: absent, ratings: absent, costs: absent }
  const state = async (resource: 'requests' | 'users') => {
    const rows: any[] = []
    let head: any
    let cursor: string | undefined
    do {
      const { body } = await h.read(resource, { ...(cursor && { cursor }) })
      head ??= body
      rows.push(...body.rows)
      cursor = body.next
    } while (cursor)
    const figures = (await h.call(`${resource}/figures`, windows)).body
    const read = { state: 'ok' as const, asOf: head.asOf, since: head.since, partial: head.partial === true }
    return { listed: { ...read, rows }, counted: { ...read, tally: figures.tally } }
  }
  const requests = await state('requests')
  const users = await state('users')
  const overview = (from: 'listed' | 'counted') => buildOverview(
    { ...input, requests: requests[from], users: users[from] } as unknown as OverviewInput, query, NOW, links)
  return { listed: overview('listed'), counted: overview('counted'), tally: requests.counted.tally }
}

for (const [name, bare] of [['whole records', false], ['records missing fields', true]] as const) {
  test(`the index counts ${name} exactly as counting every row would`, async () => {
    const h = setup()
    await h.feed([...records(bare), ...people])
    await h.send(
      { type: 'delete', resource: 'users', version: T + 1, id: us(3) },
      { type: 'delete', resource: 'requests', version: T + 1, id: rq(699) },
      { type: 'delete', resource: 'requests', version: T + 1, id: rq(300) },
      { type: 'coverage', resource: 'requests', version: T, complete: true, since: 0 },
      { type: 'coverage', resource: 'users', version: T, complete: true, since: NOW - 40 * DAY },
    )
    for (const query of queries) {
      const { listed, counted } = await both(h, query)
      assert.deepEqual(counted, listed, JSON.stringify(query))
    }
    const { counted } = await both(h, { preset: 'month' })
    assert.equal(counted.figures.requests.state, bare ? 'not_provided' : 'ok')
    assert.equal(counted.figures.activeUsers.state, 'not_provided', 'a deleted person leaves requests with no one')
  })
}

test('figures hold numbers only, stay partial until vouched for, and refuse a question that is not one', async () => {
  const h = setup()
  assert.equal((await h.call('requests/figures', overviewWindows({}, NOW))).status, 501)
  await h.feed([...records(false).slice(650), ...people])
  const windows = overviewWindows({ preset: 'month' }, NOW)
  const { body, status } = await h.call('requests/figures', windows)
  assert.deepEqual([status, body.partial, body.rows], [200, true, undefined])
  assert.doesNotMatch(JSON.stringify(body), /rq_|us_/)
  for (const bad of ['no', {}, { ...windows, current: { from: 1 } }, { ...windows, extra: 1 }, { ...windows, offsetMinutes: 'x' },
    { ...windows, days: { from: 0, to: 2000 * DAY } }])
    assert.equal((await h.call('requests/figures', bad)).status, 400, JSON.stringify(bad))
})

test('figures read the period asked for, not the whole index', async () => {
  const h = setup()
  await h.feed(records(false))
  const touched = h.watch()
  await h.call('requests/figures', overviewWindows({ preset: 'today' }, NOW))
  // Seventy days are stored; "today" and its fourteen-day chart need two of those weeks.
  const read = touched.gets.filter((key) => key.startsWith('requests/')).length
  assert.ok(read > 0 && read < 200, `${read} of 700 records read`)
})
