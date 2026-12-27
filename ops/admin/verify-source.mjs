// The private read source against the real entry: web gateway → host.ts → service binding → a stand-in Worker.
// Everything runs on this machine; records, names and numbers are invented and nothing leaves. Build the console
// first (see README.md).
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { page, requestFigures, userFigures } from './stand-in.mjs'

const base = resolve(process.argv[2] ?? '.')
const origin = 'https://tawallaha.com'
/** Derived ids, as the contract has them. */
const RQ = 'rq_' + 'abcd'.repeat(6)
const US = 'us_' + 'abcd'.repeat(6)
const DETAIL = '/v1/requests/' + RQ
const here = fileURLToPath(new URL('.', import.meta.url))
const bundle = async (options) =>
  (await build({ bundle: true, write: false, format: 'esm', external: ['node:*'], ...options })).outputFiles[0].text
// Test build only: the same entry with a route that changes the one account's role, to see what each role gets.
const adminScript = await bundle({
  stdin: {
    resolveDir: base + '/ops/admin',
    contents: `
      import worker, {AdminIdentity as Real} from '../../src/portals/admin/server/host.ts'
      import {createDurableStore} from '../../src/portals/admin/server/durable-store.ts'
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
const webScript = await bundle({ entryPoints: [here + 'web-gateway.ts'] })
// The other side as the contract asks for it: the read paths live on a named entrypoint, not on the public one.
const sourceScript = `
  import {WorkerEntrypoint} from 'cloudflare:workers'
  export class AdminRead extends WorkerEntrypoint { fetch(request) { return this.env.RECORDS.fetch(request) } }
  export default { fetch: () => new Response('public surface') }
`

const now = Date.now()
/** Must never reach the browser in any reply. */
const SECRETS = ['SECRET', '501234567', '512345678', 'a@b.co']
const answer = (rows) => ({ rows, asOf: Date.now(), since: 0 })
const GOOD = {
  'requests/query': () =>
    page([
      {
        id: RQ, status: 'new', userId: US, createdAt: now - 1000, updatedAt: now - 1000,
        category: 'plumbing', city: 'الرياض', need: 'سباك، اتصل 0501234567 أو a@b.co',
        message: 'SECRET-CHAT', token: 'SECRET-TOKEN', phone: '966501234567',
      },
    ]),
  'requests/figures': () => requestFigures(),
  'users/query': () => page([{ id: US, phone: '966501234567', name: 'SECRET-NAME', createdAt: now - 1000 }]),
  'users/figures': () => userFigures(),
  partners: () =>
    answer([
      { id: 'pt_aaaa', name: 'شركة وهمية', kind: 'company', status: 'verified', available: true, phone: '966512345678' },
      { id: 'pt_bbbb', name: 'SECRET-PERSON', kind: 'individual', status: 'verified', available: false },
    ]),
  detail: () => ({
    contacts: [{ partnerId: 'pt_aaaa', partnerName: 'شركة وهمية', partnerKind: 'company', status: 'delivered', at: now }],
    offers: [{ partnerName: 'SECRET-PERSON', partnerKind: 'individual', price: 150, currency: 'SAR', note: 'اتصل 0501234567', key: 'SECRET-KEY' }],
    messages: ['SECRET-CHAT'],
  }),
}

let replace = {}
let asked = []
const json = (body, init) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json' } })
async function records(request) {
  const path = new URL(request.url).pathname
  asked.push({ method: request.method, path, headers: [...request.headers.keys()], body: await request.text() })
  const name = path === DETAIL ? 'detail' : path.slice('/v1/'.length)
  // A replacement for `requests` or `users` stands for both of its questions.
  const changed = replace[name] ?? replace[name.split('/')[0]]
  if (changed) return changed()
  return GOOD[name] ? json(GOOD[name]()) : json({}, { status: 404 })
}

const noNetwork = () => {
  throw Error('External calls prohibited')
}

/** A fresh deployment with its owner signed in. `served` undefined: the variable is not set. */
async function deployment({ bound = true, served } = {}) {
  asked = []
  replace = {}
  const token = randomBytes(32).toString('base64url')
  const email = 'owner@example.invalid'
  const password = randomBytes(20).toString('hex')
  const workers = [
    {
      name: 'web',
      modules: true,
      script: webScript,
      compatibilityDate: '2025-12-01',
      serviceBindings: { ADMIN: 'admin', ASSETS: () => new Response('public site') },
      outboundService: noNetwork,
    },
    {
      name: 'admin',
      modules: true,
      script: adminScript,
      compatibilityDate: '2025-12-01',
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
      outboundService: noNetwork,
      serviceBindings: {
        ASSETS: () => new Response('console'),
        ...(bound ? { ADMIN_SOURCE: { name: 'source', entrypoint: 'AdminRead' } } : {}),
      },
      bindings: {
        ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
        ADMIN_OWNER_SETUP: JSON.stringify({ email, digest: createHash('sha256').update(token).digest('base64url'), expiresAt: Date.now() + 3600000 }),
        ...(served === undefined ? {} : { ADMIN_SOURCE_SERVES: served }),
      },
    },
    {
      name: 'source',
      modules: true,
      script: sourceScript,
      compatibilityDate: '2025-12-01',
      serviceBindings: { RECORDS: records },
      outboundService: noNetwork,
    },
  ]
  const mf = new Miniflare({ workers })
  let cookie = ''
  const call = (path, body) =>
    mf.dispatchFetch(origin + '/api/admin/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'x-admin-request': '1', 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    })
  /** Status and body, having checked that nothing private came with them. */
  const api = async (path, body) => {
    const reply = await call(path, body)
    const text = await reply.text()
    for (const secret of SECRETS) assert.ok(!text.includes(secret), `${path} carried ${secret}`)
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
  const signIn = async () => {
    cookie = ''
    const { challengeId } = (await api('auth/login', { email, password })).body
    const verified = await call('auth/verify', { challengeId, code: otp() })
    assert.equal(verified.status, 200, 'owner sign-in')
    cookie = verified.headers.get('set-cookie').split(';')[0]
    return verified.json()
  }
  const accepted = await api('auth/invite/accept', { token, password })
  assert.equal(accepted.status, 200)
  secret = accepted.body.secret
  // Each code is good once: activation takes the previous step, each sign-in the next.
  step = -1
  assert.equal((await api('auth/invite/confirm', { enrollmentId: accepted.body.enrollmentId, code: otp() })).status, 204)
  const session = await signIn()

  const as = async (role) => assert.equal((await mf.dispatchFetch(origin + '/api/admin/__role?role=' + role)).status, 204)
  return { mf, api, as, session, signIn }
}

async function scenario(name, options, run) {
  const d = await deployment(options)
  try {
    await run(d)
    console.log('PASS', name)
  } finally {
    await d.mf.dispose()
  }
}

const NOT_CONNECTED = { status: 503, body: { error: 'not_connected' } }
const UNAVAILABLE = { status: 503, body: { error: 'unavailable' } }
const LISTS = ['requests', 'users', 'partners']

async function nothingConnected({ api, session }) {
  assert.equal(session.role, 'owner')
  for (const list of LISTS) assert.equal(session.unavailable[list], 'not_connected', list)
  for (const list of LISTS) assert.deepEqual(await api('list/' + list, {}), NOT_CONNECTED, list)
  assert.deepEqual(await api('requests/' + RQ), NOT_CONNECTED)
  const snapshot = (await api('snapshot')).body
  for (const [key, figure] of Object.entries(snapshot.figures)) assert.deepEqual(figure, { state: 'not_connected' }, key)
  assert.equal(snapshot.asOf, null)
  assert.equal((await api('list/staff', {})).status, 200)
  assert.equal(asked.length, 0)
}

await scenario('no binding: the owner signs in, nothing is connected and there is no number', { bound: false, served: 'requests,users,partners,requestDetail' }, nothingConnected)
await scenario('a binding with nothing declared is never called', { served: undefined }, nothingConnected)

const ALL = { served: 'requests,users,partners,requestDetail' }

await scenario('connected: lists, details and counts, with identity masked and extra fields dropped', ALL, async ({ api, session, mf }) => {
  for (const list of LISTS) assert.equal(session.unavailable[list], undefined, list)
  const requests = await api('list/requests', {})
  assert.equal(requests.status, 200, JSON.stringify(requests.body))
  assert.deepEqual(requests.body.rows.map((r) => [r.id, r.userId, r.status]), [[RQ, US, 'new']])
  assert.match(requests.body.rows[0].need, /سباك/)
  const users = (await api('list/users', {})).body.rows
  assert.deepEqual(Object.keys(users[0]).sort(), ['createdAt', 'id', 'phone'])
  assert.equal(users[0].phone, '•••67')
  const partners = (await api('list/partners', {})).body.rows
  assert.deepEqual(partners.map((p) => p.name), ['شركة وهمية', undefined])
  const detail = (await api('requests/' + RQ)).body
  assert.equal(detail.contacts[0].partnerName, 'شركة وهمية')
  assert.equal(detail.offers[0].price, 150)
  assert.equal(detail.offers[0].partnerName, undefined)
  const snapshot = (await api('snapshot')).body
  assert.deepEqual(['requests', 'open', 'partners', 'newUsers'].map((k) => snapshot.figures[k].value), [1, 1, 2, 1])
  assert.deepEqual(snapshot.figures.cost, { state: 'not_connected' })
  // A page or the numbers are asked by POSTing the question, the rest by a bare GET: nothing of the person,
  // the session or the browser goes with either.
  for (const call of asked) {
    const question = /^\/v1\/(requests|users)\/(query|figures)$/.test(call.path)
    assert.equal(call.method, question ? 'POST' : 'GET', call.path)
    for (const secret of [...SECRETS, 'owner@example.invalid']) assert.ok(!call.body.includes(secret), call.path)
    for (const header of ['cookie', 'authorization', 'origin', 'user-agent', 'x-admin-request'])
      assert.ok(!call.headers.includes(header), header)
  }
  // The read paths are not a way in from outside.
  assert.equal(await (await mf.dispatchFetch(origin + '/v1/requests')).text(), 'public site')
})

await scenario('only the declared resource is connected', { served: 'partners' }, async ({ api, session }) => {
  assert.equal(session.unavailable.partners, undefined)
  assert.equal(session.unavailable.requests, 'not_connected')
  assert.equal((await api('list/partners', {})).status, 200)
  assert.deepEqual(await api('list/requests', {}), NOT_CONNECTED)
  const figures = (await api('snapshot')).body.figures
  assert.equal(figures.partners.value, 2)
  assert.deepEqual(figures.requests, { state: 'not_connected' })
  assert.deepEqual([...new Set(asked.map((a) => a.path))], ['/v1/partners'])
})

await scenario('each role gets its own share, and a refused list is not read', ALL, async ({ api, as }) => {
  await as('finance')
  for (const list of LISTS) assert.equal((await api('list/' + list, {})).status, 403, list)
  assert.equal((await api('requests/' + RQ)).status, 403)
  assert.equal(asked.length, 0)
  await as('support')
  assert.equal((await api('list/requests', {})).status, 200)
  assert.equal((await api('list/partners', {})).status, 403)
  const detail = (await api('requests/' + RQ)).body
  assert.equal(detail.contacts[0].status, 'delivered')
  assert.ok(!JSON.stringify(detail).includes('شركة وهمية') && !JSON.stringify(detail).includes('pt_aaaa'))
  assert.ok(!asked.some((a) => a.path === '/v1/partners'))
})

await scenario('a source that is down leaves sign-in working and shows no number', ALL, async ({ api, signIn }) => {
  const down = () => json({}, { status: 500 })
  replace = { requests: down, users: down, partners: down, detail: down }
  assert.equal((await signIn()).role, 'owner')
  for (const list of LISTS) assert.deepEqual(await api('list/' + list, {}), UNAVAILABLE, list)
  const snapshot = (await api('snapshot')).body
  for (const key of ['requests', 'open', 'partners', 'newUsers']) assert.deepEqual(snapshot.figures[key], { state: 'failed' }, key)
  replace = {
    requests: () => {
      throw Error('source crashed')
    },
  }
  assert.deepEqual(await api('list/requests', {}), UNAVAILABLE)
  assert.equal((await api('list/users', {})).status, 200)
})

await scenario('a slow source is dropped after five seconds and holds up nothing else', ALL, async ({ api }) => {
  replace = { requests: () => new Promise((done) => setTimeout(() => done(json(GOOD['requests/query']())), 9000)) }
  const started = Date.now()
  const slow = api('list/requests', {})
  assert.equal((await api('session')).status, 200)
  assert.equal((await api('list/partners', {})).status, 200)
  assert.ok(Date.now() - started < 3000, 'other calls waited for the slow source')
  assert.deepEqual(await slow, UNAVAILABLE)
  const took = Date.now() - started
  assert.ok(took >= 4500 && took < 8000, `gave up after ${took} ms`)
})

await scenario('anything other than the agreed records is refused whole', ALL, async ({ api }) => {
  const row = GOOD['requests/query']().rows[0]
  const cases = {
    'wrong type': () => json(page([{ ...row, createdAt: 'SECRET-CHAT' }])),
    'unknown status': () => json(page([{ ...row, status: 'SECRET-CHAT' }])),
    'duplicate id': () => json(page([row, row])),
    'a phone number as id': () => json(page([{ ...row, id: 'us_966501234567' }])),
    'no asOf': () => json({ ...page([row]), asOf: undefined }),
    'not a list': () => json({ ...page([]), rows: 'SECRET-CHAT' }),
    'a cursor of its own making': () => json({ ...page([row]), next: 'SECRET-CHAT' }),
    'a web page': () => new Response('<p>SECRET-CHAT</p>', { headers: { 'content-type': 'text/html' } }),
    'broken json': () => json('{"rows":['),
    redirect: () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/records' } }),
    'over the size limit': () => json({ ...page([]), padding: 'x'.repeat(6 * 1024 * 1024) }),
  }
  for (const [name, reply] of Object.entries(cases)) {
    replace = { requests: reply }
    assert.deepEqual(await api('list/requests', {}), UNAVAILABLE, name)
    assert.deepEqual((await api('snapshot')).body.figures.requests, { state: 'failed' }, name)
  }
  assert.equal((await api('list/partners', {})).status, 200)
  // Numbers counted by the source are checked one by one.
  const good = requestFigures()
  replace = { 'requests/figures': () => json({ ...good, tally: { ...good.tally, open: 'SECRET-CHAT' } }) }
  assert.deepEqual((await api('snapshot')).body.figures.open, { state: 'failed' })
  replace = { detail: () => json({ offers: [{ price: 'SECRET-CHAT', currency: 'SAR' }] }) }
  const detail = await api('requests/' + RQ)
  assert.equal(detail.status, 200)
  assert.equal(detail.body.detail, 'failed')
  assert.equal(detail.body.offers, undefined)
})
