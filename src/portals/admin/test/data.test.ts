import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DemoAdminApi } from '../src/api/demo.js'
import { httpApi } from '../src/api/http.js'
import { runQuery, urgentOrder } from '../src/api/query.js'
import { coverageGaps, growth, rowsOf, DAY } from '../src/lib/metrics.js'
import { ApiError, periods, type Overview } from '../../../../shared/contracts/admin/index.js'

const NOW = new Date('2026-12-26T20:00:00Z').getTime()
const api = new DemoAdminApi({ now: () => NOW, size: { users: 300, partners: 60, requests: 3000 } })
api.demoSignIn('owner')

test('rows are not read from a source that is refused, down, or starts after the period', () => {
  const fails = (code: string) => (e: unknown) => e instanceof ApiError && e.code === code
  const ok = { state: 'ok' as const, rows: [1], asOf: NOW, since: NOW - DAY }
  assert.deepEqual(rowsOf(ok), [1])
  assert.deepEqual(rowsOf(ok, NOW - DAY), [1])
  assert.throws(() => rowsOf(ok, NOW - 2 * DAY), fails('unavailable'))
  assert.throws(() => rowsOf({ state: 'unavailable', reason: 'failed' }), fails('unavailable'))
  assert.throws(() => rowsOf({ state: 'forbidden' }), fails('forbidden'))
})

const figure = (o: Overview, key: keyof Overview['figures']) => {
  const found = o.figures[key]
  assert.equal(found.state, 'ok', key)
  return found as Extract<Overview['figures'][typeof key], { state: 'ok' }>
}

test('each dashboard figure equals the total of the records it links to', async () => {
  for (const preset of ['today', 'yesterday', 'week', 'month'] as const) {
    const o = await api.overview({ preset })
    const count = async (extra: object) => (await api.list('requests', { ...o.period, ...extra })).total
    assert.equal(figure(o, 'requests').value, await count({}), preset)
    assert.equal(figure(o, 'completed').value, await count({ timeField: 'completedAt' }), preset)
    assert.equal(figure(o, 'cancelled').value, await count({ filters: { status: 'cancelled' } }), preset)
    assert.equal(figure(o, 'newUsers').value, (await api.list('users', o.period)).total, preset)
  }
})

test('comparison periods have equal length and do not overlap', () => {
  for (const preset of ['today', 'yesterday', 'week', 'month'] as const) {
    const { current, previous } = periods({ preset }, NOW)
    assert.equal(current.to - current.from, previous.to - previous.from)
    assert.ok(previous.to <= current.from + DAY)
  }
  const { current, previous } = periods({ preset: 'custom', from: '2026-12-20', to: '2026-12-22' }, NOW)
  assert.deepEqual(previous, { from: current.from - 3 * DAY, to: current.from })
})

test('empty periods report no data rather than zero rates', async () => {
  const o = await api.overview({ preset: 'custom', from: '2000-01-01', to: '2000-01-01' })
  assert.equal(figure(o, 'successRate').value, null)
  assert.equal(figure(o, 'responseMs').value, null)
  assert.equal(growth(5, 0), null)
})

test('paging is stable and bounded over large data', () => {
  const rows = Array.from({ length: 100_000 }, (_, i) => ({ id: `R-${i}`, createdAt: i, status: i % 2 ? 'a' : 'b' }))
  const started = performance.now()
  const page = runQuery(rows, { filters: { status: 'a' }, sort: 'createdAt', dir: 'desc', page: 3, pageSize: 25 }, ['id'])
  assert.ok(performance.now() - started < 1000)
  assert.equal(page.total, 50_000)
  assert.equal(page.rows.length, 25)
  assert.equal(page.rows[0]!.id, 'R-99899')
  assert.equal(runQuery(rows, { pageSize: 9999 }, []).rows.length, 200)
  assert.equal(runQuery(rows, { page: 9_999_999 }, []).page, 4000)
})

test('the intervention queue is ordered by priority then age', () => {
  const order = urgentOrder([
    { id: 'n', priority: 'normal' as const, attentionSince: 1 },
    { id: 'c2', priority: 'critical' as const, attentionSince: 9 },
    { id: 'c1', priority: 'critical' as const, attentionSince: 2 },
  ])
  assert.deepEqual(order.map((x) => x.id), ['c1', 'c2', 'n'])
})

test('coverage gaps rank unserved demand first', () => {
  const gaps = coverageGaps(api.db.requests, [], 0)
  assert.equal(gaps[0]!.supply, 0)
  assert.ok(gaps[0]!.demand >= gaps.at(-1)!.demand)
})

test('accepted messages are never counted as delivered', () => {
  for (const m of api.db.messages) if (m.status === 'accepted' || m.status === 'sent') assert.equal(m.deliveredAt, undefined)
})

test('the HTTP client maps server and network failures to typed errors', async () => {
  const forbidden = httpApi('/x', async () => Response.json({}, { status: 403 }))
  await assert.rejects(forbidden.session(), { code: 'forbidden' })
  const down = httpApi('/x', async () => Promise.reject(new TypeError('network')))
  await assert.rejects(down.alerts(), { code: 'offline' })
})

test('a request whose priority is unknown queues after those that have one', () => {
  const rows = [{ id: 'unknown', attentionSince: 1 }, { id: 'low', priority: 'low' as const, attentionSince: 3 }, { id: 'critical', priority: 'critical' as const, attentionSince: 2 }]
  assert.deepEqual(urgentOrder(rows).map((r) => r.id), ['critical', 'low', 'unknown'])
})
