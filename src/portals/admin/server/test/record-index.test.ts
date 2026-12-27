import assert from 'node:assert/strict'
import { test } from 'node:test'
import { COVERAGE_LASTS_MS, type IndexEvent } from '../../../../../shared/contracts/admin/index.js'
import { MAX_ROWS, recordIndex, type IndexStorage } from '../record-index.js'

const NOW = Date.UTC(2026, 11, 27, 12)
const T = NOW - 60_000
const rq = (c = 'a') => `rq_${c.repeat(24)}`
const us = (c = 'a') => `us_${c.repeat(24)}`

/** All or nothing, like the Durable Object storage it stands for. */
function memory() {
  let data = new Map<string, unknown>()
  let broken = false
  const storage: IndexStorage = {
    async transaction(run) {
      if (broken) throw new Error('storage down')
      const copy = new Map(data)
      const result = await run({
        get: async <T>(key: string) => structuredClone(copy.get(key)) as T | undefined,
        put: async (key, value) => void copy.set(key, structuredClone(value)),
        list: async <T>({ prefix }: { prefix: string }) =>
          new Map([...copy].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T])),
      })
      data = copy
      return result
    },
  }
  return { storage, stored: () => JSON.stringify([...data]), break: () => { broken = true } }
}

function setup() {
  const store = memory()
  let now = NOW
  const index = recordIndex(store.storage, () => now)
  const post = async (body: unknown, path = '/v1/events', method = 'POST') => {
    const response = await index.events(new Request(`https://index${path}`, {
      method, headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    }))
    return { status: response.status, body: (await response.json()) as { results?: string[] } }
  }
  const send = async (...events: unknown[]) => (await post({ events })).body.results!
  const read = async (resource: string) => {
    const response = await index.read(new Request(`https://index/v1/${resource}`))
    return { status: response.status, body: (await response.json()) as { rows: any[]; asOf: number; since: number; partial?: boolean } }
  }
  const rows = async (resource: string) => (await read(resource)).body.rows
  return { ...store, post, send, read, rows, at: (time: number) => { now = time } }
}

const request = (version: number, record: object = {}): IndexEvent =>
  ({ type: 'upsert', resource: 'requests', version, record: { id: rq(), status: 'new', ...record } })
const user = (version: number, record: object = {}): IndexEvent =>
  ({ type: 'upsert', resource: 'users', version, record: { id: us(), ...record } })
const remove = (resource: 'requests' | 'users', version: number, id = resource === 'requests' ? rq() : us()): IndexEvent =>
  ({ type: 'delete', resource, version, id })
const coverage = (version: number, complete = true, since = T - 1000, resource: 'requests' | 'users' = 'requests'): IndexEvent =>
  ({ type: 'coverage', resource, version, complete, since })

test('an index no producer has spoken to is not connected, which is not the same as empty', async () => {
  const { read, send } = setup()
  assert.deepEqual([(await read('requests')).status, (await read('users')).status], [501, 501])
  await send(request(T))
  assert.equal((await read('requests')).status, 200)
  assert.equal((await read('users')).status, 501, 'each resource has its own producer state')
})

test('a summary is kept as sent and listed, one row for one id', async () => {
  const { send, rows } = setup()
  const record = { status: 'contacting', userId: us(), createdAt: T - 5000, city: 'خميس مشيط', category: 'نقل أثاث', language: 'ar', offersCount: 0 }
  assert.deepEqual(await send(request(T, record)), ['applied'])
  assert.deepEqual(await rows('requests'), [{ id: rq(), ...record }])
})

test('the same event again changes nothing, and another content under the same version is a conflict', async () => {
  const { send, rows } = setup()
  await send(request(T, { status: 'contacting' }))
  assert.deepEqual(await send(request(T, { status: 'contacting' }), request(T, { status: 'completed' })), ['duplicate', 'conflict'])
  assert.deepEqual((await rows('requests')).map((r) => r.status), ['contacting'])
})

test('a late event never takes a record back to an earlier state', async () => {
  const { send, rows } = setup()
  assert.deepEqual(
    await send(request(T + 20, { status: 'completed' }), request(T + 10, { status: 'offers_received' })),
    ['applied', 'stale'],
  )
  assert.deepEqual((await rows('requests')).map((r) => r.status), ['completed'])
})

test('a deleted request never comes back, whatever arrives afterwards', async () => {
  const { send, rows } = setup()
  await send(request(T))
  assert.deepEqual(await send(remove('requests', T + 10)), ['applied'])
  assert.deepEqual(await send(request(T + 5), request(T + 500), remove('requests', T + 10)), ['gone', 'gone', 'duplicate'])
  assert.deepEqual(await rows('requests'), [])
})

test('a request delete wins even when it is older than what it deletes', async () => {
  const { send, rows } = setup()
  await send(request(T + 100))
  assert.deepEqual(await send(remove('requests', T)), ['applied'])
  assert.deepEqual(await rows('requests'), [])
})

test('a delete that overtakes its record still holds', async () => {
  const { send, rows } = setup()
  assert.deepEqual(await send(remove('requests', T + 10), request(T)), ['applied', 'gone'])
  assert.deepEqual(await send(remove('users', T + 10), user(T)), ['applied', 'gone'])
  assert.deepEqual([await rows('requests'), await rows('users')], [[], []])
})

test('a person returns only with something newer than their deletion', async () => {
  const { send, rows } = setup()
  await send(user(T), remove('users', T + 10))
  assert.deepEqual(await send(user(T + 5), user(T + 10)), ['gone', 'gone'])
  assert.deepEqual(await send(user(T + 20, { language: 'ar' })), ['applied'])
  assert.deepEqual(await send(remove('users', T + 10)), ['stale'], 'the old deletion does not remove the return')
  assert.deepEqual((await rows('users')).map((r) => r.language), ['ar'])
})

test('a request does not keep naming a person who was deleted', async () => {
  const { send, rows } = setup()
  await send(user(T), request(T, { userId: us() }))
  assert.equal((await rows('requests'))[0].userId, us())
  await send(remove('users', T + 10))
  assert.equal((await rows('requests'))[0].userId, undefined)
})

test('nothing outside the summary gets in: no conversation, phone number, name or raw id', async () => {
  const { send, stored, read } = setup()
  const bad: unknown[] = [
    request(T, { need: 'SECRET message' }), request(T, { messages: ['SECRET'] }), request(T, { phone: '966501234567' }),
    user(T, { name: 'SECRET' }), user(T, { phone: '966501234567' }), user(T, { preferences: ['SECRET'] }),
    request(T, { id: '966501234567' }), request(T, { id: 'ab12'.repeat(16) }), request(T, { id: `us_${'a'.repeat(24)}` }),
    request(T, { userId: '966501234567' }), remove('users', T, '966501234567'),
    request(T, { city: 'الرياض 0501234567' }), request(T, { city: '٠٥٠١٢٣٤٥٦٧' }), request(T, { category: 'x'.repeat(41) }),
    request(T, { language: 'call me' }), request(T, { status: 'SECRET' }), request(T, { priority: 'SECRET' }),
    user(T, { status: 'deleted' }), request(T, { offersCount: 966501234567 }), request(T, { createdAt: 966501234567 }),
    request(T, { offersCount: -1 }), request(T, { offersCount: 1.5 }), request(T, { city: null }),
    { ...request(T), note: 'SECRET' }, { ...request(T), resource: 'partners' }, { ...request(T), type: 'patch' },
    { type: 'upsert', resource: 'requests', version: T }, coverage(T, true, T + 1), null, 'SECRET',
  ]
  assert.deepEqual(await send(...bad), bad.map(() => 'rejected'))
  assert.equal(stored(), '[]')
  assert.equal((await read('requests')).status, 501, 'a producer that only sent rubbish is not connected')
})

test('a version that is not a recent clock reading is refused, so none can block what follows', async () => {
  const { send } = setup()
  const versions = [0, 5, -T, T + 0.5, NOW + 10 * 60_000, String(T), undefined]
  assert.deepEqual(await send(...versions.map((v) => request(v as number))), versions.map(() => 'rejected'))
  assert.deepEqual(await send(request(NOW + 60_000)), ['applied'], 'a clock a minute ahead is normal')
})

test('one bad event does not hold back the others', async () => {
  const { send, rows } = setup()
  assert.deepEqual(await send(request(T, { need: 'SECRET' }), user(T)), ['rejected', 'applied'])
  assert.equal((await rows('users')).length, 1)
})

test('without a promise of completeness the reading is a part', async () => {
  const { send, read } = setup()
  await send(request(T + 5))
  const { body } = await read('requests')
  assert.deepEqual([body.partial, body.asOf, body.since], [true, T + 5, T + 5])
})

test('a promise of completeness holds from its start date until it lapses or is withdrawn', async () => {
  const { send, read, at } = setup()
  await send(request(T), coverage(T + 10, true, T - 1000))
  let { body } = await read('requests')
  assert.deepEqual([body.partial, body.asOf, body.since], [undefined, T + 10, T - 1000])

  at(T + 10 + COVERAGE_LASTS_MS + 1)
  assert.equal((await read('requests')).body.partial, true, 'a producer gone quiet is not vouched for')

  await send(coverage(T + 20 + COVERAGE_LASTS_MS))
  assert.equal((await read('requests')).body.partial, undefined)
  await send(coverage(T + 30 + COVERAGE_LASTS_MS, false, 0))
  assert.equal((await read('requests')).body.partial, true)
})

test('a late promise does not undo a later withdrawal', async () => {
  const { send, read } = setup()
  assert.deepEqual(
    await send(coverage(T + 20, false, 0), coverage(T + 10), coverage(T + 20, false, 0), coverage(T + 20)),
    ['applied', 'stale', 'duplicate', 'conflict'],
  )
  assert.equal((await read('requests')).body.partial, true)
})

test('a promise alone connects an empty resource', async () => {
  const { send, read } = setup()
  await send(coverage(T, true, 0, 'users'))
  assert.deepEqual((await read('users')).body, { rows: [], asOf: T, since: 0 })
})

test('each door answers only its own requests', async () => {
  const { post, stored } = setup()
  for (const [path, method] of [['/v1/requests', 'POST'], ['/v1/events', 'GET'], ['/v1/events', 'PUT'], ['/', 'POST']] as const)
    assert.equal((await post({ events: [request(T)] }, path, method)).status, 404, `${method} ${path}`)
  const h = setup()
  for (const path of ['events', `requests/${rq()}`, 'partners']) assert.equal((await h.read(path)).status, 404, path)
  assert.equal(stored(), '[]')
})

test('a batch that cannot be read is refused whole', async () => {
  const { post, stored } = setup()
  const many = Array.from({ length: 101 }, (_, i) => request(T + i))
  for (const body of ['not json', '[]', '{}', { events: 'x' }, { events: [] }, { events: many }, 'x'.repeat(70_000)])
    assert.equal((await post(body)).status, 400, JSON.stringify(body).slice(0, 40))
  assert.equal(stored(), '[]')
})

test('a storage failure is an error to try again, never a success', async () => {
  const h = setup()
  h.break()
  assert.equal((await h.post({ events: [request(T)] })).status, 503)
  assert.equal((await h.read('requests')).status, 503)
})

test('a list too large to carry gives the newest records and says it is partial', async () => {
  const { send, read } = setup()
  const letters = (n: number) => [...n.toString(16).padStart(24, '0')].map((c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]).join('')
  const one = (n: number) => request(T, { id: `rq_${letters(n)}`, createdAt: T - 100_000 + n })
  for (let from = 0; from < MAX_ROWS; from += 100)
    await send(...Array.from({ length: Math.min(100, MAX_ROWS - from) }, (_, i) => one(from + i)))
  await send(coverage(T))
  const full = (await read('requests')).body
  assert.deepEqual([full.rows.length, full.partial], [MAX_ROWS, undefined])
  await send(one(MAX_ROWS), one(MAX_ROWS + 1))
  const cut = (await read('requests')).body
  assert.deepEqual([cut.rows.length, cut.partial], [MAX_ROWS, true])
  const ids = new Set(cut.rows.map((row) => row.id))
  assert.ok(ids.has(`rq_${letters(MAX_ROWS + 1)}`) && !ids.has(`rq_${letters(0)}`) && !ids.has(`rq_${letters(1)}`), 'the oldest are left out')
})
