// The summary index end to end, inside workerd on this machine: an invented producer → service binding → the
// reader's `AdminEvents` → the index's Durable Object → `AdminRead` → service binding → the console's `host.ts`.
// Records are invented and nothing leaves. Miniflare and esbuild are taken from the folder given (default
// ops/admin, see its README): node src/portals/admin/server/test/index.workerd.mjs [folder]
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('..', import.meta.url))
const tools = resolve(process.argv[2] ?? server + '../../../../ops/admin')
const require = createRequire(tools + '/package.json')
const { build } = require('esbuild')
const { Miniflare } = require('miniflare')
const origin = 'https://tawallaha.com'

const bundle = async (options) =>
  (await build({ bundle: true, write: false, format: 'esm', external: ['node:*', 'cloudflare:*'], ...options })).outputFiles[0].text
/** Comments here are whole lines, so that is all there is to take out. */
const config = JSON.parse((await readFile(server + '../wrangler.admin-read.jsonc', 'utf8')).replace(/^\s*\/\/.*$/gm, ''))
assert.deepEqual([config.workers_dev, config.preview_urls, config.routes, config.route], [false, false, undefined, undefined])
assert.ok(config.durable_objects.bindings.some((b) => b.name === 'ADMIN_INDEX' && b.class_name === 'AdminIndex'))
assert.deepEqual(config.migrations, [{ tag: 'v1', new_sqlite_classes: ['AdminIndex'] }])
console.log('PASS the reader has no address of its own and declares the index storage')

// Test build only: the same entry with a route that changes the one account's role.
const adminScript = await bundle({
  stdin: {
    resolveDir: server + 'test',
    contents: `
      import worker, {AdminIdentity as Real} from '../host.ts'
      import {createDurableStore} from '../durable-store.ts'
      export class AdminIdentity extends Real {
        async fetch(request) {
          const url = new URL(request.url)
          if (url.pathname !== '/api/admin/__role') return super.fetch(request)
          await createDurableStore(this.state.storage).transaction(async (tx) => {
            for (const [id, staff] of await tx.entries('staff'))
              await tx.put('staff', id, {...staff, role: url.searchParams.get('role')})
          })
          return new Response(null, {status: 204})
        }
      }
      export default worker
    `,
  },
})
const readerScript = await bundle({ entryPoints: [server + 'directory-worker.ts'] })
/** Stands for the WhatsApp Worker: it passes on whatever it is told to the door it is bound to. */
const producerScript = `export default { fetch(request, env) {
  const url = new URL(request.url)
  return env[url.searchParams.get('door')].fetch('https://admin-read' + url.pathname, {
    method: request.method, headers: {'content-type': 'application/json'},
    body: request.method === 'POST' ? request.body : undefined,
  })
} }`

const noNetwork = () => {
  throw Error('a Worker tried to reach the network')
}

/** `console` names the console's Worker: a new name gives it new accounts while the index keeps its storage. */
async function deployment(persist, consoleName = 'admin') {
  const email = 'owner@tawallaha.test'
  const password = randomBytes(12).toString('hex')
  const token = randomBytes(24).toString('base64url')
  const mf = new Miniflare({
    ...(persist && { durableObjectsPersist: persist }),
    workers: [
      {
        name: consoleName, modules: true, script: adminScript, compatibilityDate: '2025-12-01',
        compatibilityFlags: ['nodejs_compat'], outboundService: noNetwork,
        durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
        serviceBindings: { ASSETS: () => new Response('console'), ADMIN_SOURCE: { name: config.name, entrypoint: 'AdminRead' } },
        bindings: {
          ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
          ADMIN_OWNER_SETUP: JSON.stringify({ email, digest: createHash('sha256').update(token).digest('base64url'), expiresAt: Date.now() + 3600000 }),
          ADMIN_SOURCE_SERVES: 'requests,users',
        },
      },
      {
        name: config.name, modules: true, script: readerScript, compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags, outboundService: noNetwork,
        durableObjects: { ADMIN_INDEX: { className: 'AdminIndex', useSQLite: true } },
      },
      {
        name: 'producer', modules: true, script: producerScript, compatibilityDate: '2025-12-01', outboundService: noNetwork,
        serviceBindings: {
          EVENTS: { name: config.name, entrypoint: 'AdminEvents', props: { source: 'invented-producer' } },
          READ: { name: config.name, entrypoint: 'AdminRead' },
          PUBLIC: config.name,
        },
      },
    ],
  })
  let cookie = ''
  const call = (path, body) =>
    mf.dispatchFetch(origin + '/api/admin/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'x-admin-request': '1', 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    })
  const api = async (path, body) => {
    const reply = await call(path, body)
    const text = await reply.text()
    assert.ok(!text.includes('SECRET'), `${path} carried what was never to be stored`)
    return { status: reply.status, body: text ? JSON.parse(text) : undefined }
  }

  let secret = ''
  let step = 0
  const otp = () => {
    const bits = Array.from(secret, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(x).toString(2).padStart(5, '0')).join('')
    const counter = Buffer.alloc(8)
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + step++))
    const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(counter).digest()
    return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
  }
  const accepted = await api('auth/invite/accept', { token, password })
  assert.equal(accepted.status, 200)
  secret = accepted.body.secret
  // Each code is good once: activation takes the previous step, sign-in the next.
  step = -1
  assert.equal((await api('auth/invite/confirm', { enrollmentId: accepted.body.enrollmentId, code: otp() })).status, 204)
  const { challengeId } = (await api('auth/login', { email, password })).body
  const verified = await call('auth/verify', { challengeId, code: otp() })
  assert.equal(verified.status, 200, 'owner sign-in')
  cookie = verified.headers.get('set-cookie').split(';')[0]

  const producer = await mf.getWorker('producer')
  const door = async (name, path, body, method = body === undefined ? 'GET' : 'POST') => {
    const reply = await producer.fetch(`https://producer${path}?door=${name}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await reply.text()
    return { status: reply.status, body: text ? JSON.parse(text) : undefined }
  }
  const send = async (...events) => {
    const reply = await door('EVENTS', '/v1/events', { events })
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body.results
  }
  const as = async (role) => assert.equal((await mf.dispatchFetch(origin + '/api/admin/__role?role=' + role)).status, 204)
  const snapshot = async () => {
    const reply = await api('snapshot?preset=month')
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body
  }
  return { mf, api, as, door, send, snapshot }
}

async function scenario(name, run, persist, consoleName) {
  const d = await deployment(persist, consoleName)
  try {
    await run(d)
    console.log('PASS', name)
  } finally {
    await d.mf.dispose()
  }
}

/** An invented derived id, as a producer would make one. */
const id = (prefix, n) => prefix + Array.from(createHash('sha256').update(prefix + n).digest().subarray(0, 12), (b) => 'abcdefghijklmnop'[b >> 4] + 'abcdefghijklmnop'[b & 15]).join('')
const now = Date.now()
const upsert = (n, version, record = {}) => ({ type: 'upsert', resource: 'requests', version, record: { id: id('rq_', n), status: 'new', ...record } })
const person = (n, version, record = {}) => ({ type: 'upsert', resource: 'users', version, record: { id: id('us_', n), ...record } })
const remove = (resource, n, version) => ({ type: 'delete', resource, version, id: id(resource === 'requests' ? 'rq_' : 'us_', n) })
const coverage = (resource, version, complete = true, since = 0) => ({ type: 'coverage', resource, version, complete, since })
const list = async (d, resource, body = {}) => (await d.api('list/' + resource, body)).body

await scenario('before any producer the screens say not connected, and give no number', async (d) => {
  for (const resource of ['requests', 'users'])
    assert.deepEqual(await d.api('list/' + resource, {}), { status: 503, body: { error: 'not_connected' } })
  const overview = await d.snapshot()
  for (const key of ['requests', 'open', 'newUsers']) assert.deepEqual(overview.figures[key], { state: 'not_connected' }, key)
})

await scenario('events reach the console as a partial reading, and are counted only once promised complete', async (d) => {
  assert.deepEqual(await d.send(
    person(1, now - 3000, { language: 'ar', city: 'جدة', createdAt: now - 9000 }),
    upsert(1, now - 2000, { status: 'contacting', userId: id('us_', 1), city: 'جدة', createdAt: now - 8000, offersCount: 0 }),
    upsert(2, now - 2000, { status: 'completed', createdAt: now - 7000, completedAt: now - 2000 }),
  ), ['applied', 'applied', 'applied'])
  const partial = await list(d, 'requests')
  assert.deepEqual([partial.partial, partial.rows.length, partial.total, partial.counts], [true, 2, undefined, undefined])
  assert.deepEqual((await d.snapshot()).figures.requests, { state: 'partial' })
  await d.send(coverage('requests', now - 1000), coverage('users', now - 1000))
  const whole = await list(d, 'requests')
  assert.deepEqual([whole.partial, whole.total, whole.counts.contacting, whole.counts.completed], [undefined, 2, 1, 1])
  assert.equal((await d.snapshot()).figures.requests.value, 2)
  assert.equal((await list(d, 'users')).total, 1)
})

await scenario('late, repeated and post-deletion events change nothing, and a refused one is never stored', async (d) => {
  // Promised complete, so that the totals below are given at all.
  await d.send(coverage('requests', now - 10_000), coverage('users', now - 10_000))
  await d.send(person(1, now - 9000), upsert(1, now - 5000, { status: 'completed', userId: id('us_', 1) }))
  assert.deepEqual(await d.send(upsert(1, now - 8000, { status: 'contacting' }), upsert(1, now - 5000, { status: 'completed', userId: id('us_', 1) })), ['stale', 'duplicate'])
  assert.deepEqual((await list(d, 'requests')).rows.map((r) => r.status), ['completed'])
  assert.deepEqual(await d.send(remove('users', 1, now - 4000), person(1, now - 6000)), ['applied', 'gone'])
  assert.deepEqual([(await list(d, 'users')).total, (await list(d, 'requests')).rows[0].userId], [0, undefined])
  assert.deepEqual(await d.send(remove('requests', 1, now - 3000), upsert(1, now - 1000), upsert(1, now - 7000)), ['applied', 'gone', 'gone'])
  assert.equal((await list(d, 'requests')).total, 0)
  assert.deepEqual(await d.send(upsert(2, now, { need: 'SECRET' }), person(2, now, { phone: 'SECRET' })), ['rejected', 'rejected'])
  assert.deepEqual([(await list(d, 'requests')).total, (await list(d, 'users')).total], [0, 0])
})

await scenario('events sent at once, out of order, leave the newest state', async (d) => {
  const statuses = ['new', 'contacting', 'awaiting_partner', 'offers_received', 'coordinated']
  const versions = Array.from({ length: 60 }, (_, i) => now - 60_000 + ((i * 37) % 60) * 100)
  const newest = Math.max(...versions)
  await Promise.all(versions.map((v) => d.send(upsert(1, v, { status: v === newest ? 'completed' : statuses[v % statuses.length] }))))
  const { rows } = await list(d, 'requests')
  assert.deepEqual([rows.length, rows[0].status], [1, 'completed'])
})

await scenario('ten thousand requests are paged through while they are updated and deleted', async (d) => {
  const total = 10_000
  // Ten records share each creation time, so pages are cut inside a tie.
  const at = (n) => now - 1_000_000 + Math.floor(n / 10)
  for (let batch = 0; batch < total / 100; batch++)
    await d.send(...Array.from({ length: 100 }, (_, i) => upsert(batch * 100 + i, now - 1000, { city: 'الرياض', createdAt: at(batch * 100 + i) })))
  await d.send(coverage('requests', now - 900))
  const newestFirst = Array.from({ length: total }, (_, n) => ({ n, id: id('rq_', n) }))
    .sort((a, b) => at(b.n) - at(a.n) || (a.id < b.id ? 1 : -1))

  const seen = []
  const gone = new Set()
  let arrived = 0
  let cursor
  let pages = 0
  let slowest = 0
  do {
    const started = Date.now()
    const page = await list(d, 'requests', { pageSize: 200, cursor })
    slowest = Math.max(slowest, Date.now() - started)
    assert.equal(page.total, total - gone.size + arrived, `total on page ${pages + 1}`)
    assert.ok(page.rows.every((r) => !gone.has(r.id)), 'a deleted record was listed')
    seen.push(...page.rows.map((r) => r.id))
    cursor = page.cursors.next
    pages++
    if (pages % 10 === 1 && pages < 45) {
      // One already shown, the one the cursor stands on and one still to come are deleted; another changes, one arrives.
      const doomed = [seen[pages], seen.at(-1), newestFirst[seen.length + 300].id]
      const version = now - 500 + pages
      await d.send(...doomed.map((key) => ({ type: 'delete', resource: 'requests', version, id: key })),
        upsert(newestFirst[seen.length + 400].n, version, { status: 'contacting', createdAt: now }),
        upsert(total + pages, version, { createdAt: now }))
      for (const key of doomed) gone.add(key)
      arrived++
    }
  } while (cursor)
  assert.equal(new Set(seen).size, seen.length, 'a record was listed twice')
  const listed = new Set(seen)
  assert.deepEqual(newestFirst.filter((r) => !gone.has(r.id) && !listed.has(r.id)), [], 'a record that stayed was never listed')
  const asked = Date.now()
  assert.equal((await d.snapshot()).figures.requests.value, total - gone.size + arrived)
  console.log(`     ${pages} pages of 200, the slowest ${slowest} ms; the overview over all of them ${Date.now() - asked} ms`)
}, undefined)

await scenario('each door is one way, and neither is public', async (d) => {
  const event = { events: [upsert(1, now)] }
  const ask = { filters: {}, order: 'created', dir: 'desc', limit: 1 }
  const reads = ['/v1/requests/query', '/v1/users/query', '/v1/requests/figures', '/v1/users/figures']
  assert.equal((await d.door('READ', '/v1/events', event)).status, 404)
  assert.equal((await d.door('PUBLIC', '/v1/events', event)).status, 404)
  for (const path of reads) assert.equal((await d.door('PUBLIC', path, ask)).status, 404, path)
  assert.equal((await d.api('list/requests', {})).body.error, 'not_connected', 'none of these wrote')
  await d.send(upsert(1, now))
  for (const path of reads) assert.equal((await d.door('EVENTS', path, ask)).status, 404, path)
  assert.equal((await d.door('EVENTS', '/v1/events', undefined, 'DELETE')).status, 404)
  assert.equal((await d.api('v1/events', event)).status, 404)
  // The read door takes questions, and nothing that would change the index.
  assert.equal((await d.door('READ', '/v1/requests/query', ask)).body.rows.length, 1)
  assert.equal((await d.door('READ', '/v1/requests/query', { ...ask, ...event })).status, 400)
  assert.equal((await d.door('READ', '/v1/requests/query', undefined, 'DELETE')).status, 404)
})

await scenario('each role reads only its own screens, and who a request belongs to needs the people right', async (d) => {
  await d.send(person(1, now - 100), upsert(1, now - 100, { userId: id('us_', 1) }))
  await d.as('finance')
  for (const resource of ['requests', 'users']) assert.equal((await d.api('list/' + resource, {})).status, 403)
  await d.as('support')
  // Nothing promised this source complete, so it lists without a total.
  assert.equal((await list(d, 'requests')).rows.length, 1)
})

const persist = await mkdtemp(join(tmpdir(), 'tawallaha-index-'))
try {
  await scenario('records are stored', async (d) => {
    await d.send(upsert(1, now - 5000), upsert(2, now - 5000), remove('requests', 1, now - 4000))
  }, persist)
  await scenario('after a restart the records and the memory of deletions are still there', async (d) => {
    assert.deepEqual((await list(d, 'requests')).rows.map((r) => r.id), [id('rq_', 2)])
    assert.deepEqual(await d.send(upsert(1, now)), ['gone'])
  }, persist, 'admin-after')
} finally {
  await rm(persist, { recursive: true, force: true })
}
