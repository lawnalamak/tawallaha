// Both ends of the partner directory: web gateway → host.ts → service binding → the reader's `AdminRead` →
// cross-script Durable Object → the real `PilotChat` of the WhatsApp Worker, which keeps the directory.
// The WhatsApp code is only read, from a checkout given as the second argument, and is not changed. Everything runs
// on this machine; partners are invented and nothing leaves. See README.md.
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

const base = resolve(process.argv[2] ?? '.')
assert.ok(process.argv[3], 'usage: node ops/admin/verify-directory.mjs <this repository> <WhatsApp checkout>')
const whatsapp = resolve(process.argv[3])
const origin = 'https://tawallaha.com'
const here = fileURLToPath(new URL('.', import.meta.url))
const bundle = async (options) =>
  (await build({
    bundle: true, write: false, format: 'esm', external: ['node:*', 'cloudflare:*'], nodePaths: [here + 'node_modules'],
    ...options,
  })).outputFiles[0].text
/** Comments here are whole lines, so that is all there is to take out. */
const jsonc = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\s*\/\/.*$/gm, ''))

// The two sides must be configured for the same directory before anything else is worth checking.
const theirs = await jsonc(whatsapp + '/wrangler.tawallaha.jsonc')
const mine = await jsonc(base + '/src/portals/admin/wrangler.admin-read.jsonc')
const [chats] = mine.durable_objects.bindings
assert.equal(chats.script_name, theirs.name, 'the reader binds another Worker')
assert.ok(theirs.durable_objects.bindings.some((b) => b.name === chats.name && b.class_name === chats.class_name))
assert.deepEqual(mine.vars, { WABA_ID: theirs.vars.WABA_ID, PHONE_ID: theirs.vars.PHONE_ID })
assert.deepEqual([mine.workers_dev, mine.preview_urls, mine.routes, mine.route], [false, false, undefined, undefined])
console.log('PASS the reader names the same directory and has no address of its own')

// Test build only: the same entry with a route that changes the one account's role.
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
const readerScript = await bundle({ entryPoints: [base + '/src/portals/admin/server/directory-worker.ts'] })
// The WhatsApp object as it is, with a log of what it is asked. Partners are written by their own functions.
const whatsappScript = await bundle({
  stdin: {
    resolveDir: whatsapp + '/server/wa',
    contents: `
      import {PilotChat as Real} from './worker.ts'
      import {directoryId, registry, validPartner} from './network.ts'
      export class PilotChat extends Real {
        constructor(state, env) { super(state, env); this.raw = state.storage; this.seen = [] }
        async fetch(request) {
          const url = new URL(request.url)
          if (url.hostname === 'probe') return Response.json({
            seen: this.seen, stored: [...await this.raw.list()], alarm: await this.raw.getAlarm(),
          })
          if (url.pathname === '/directory') this.seen.push(await request.clone().json())
          return super.fetch(request)
        }
      }
      export default { async fetch(request, env) {
        if (new URL(request.url).pathname === '/probe')
          return env.CHATS.get(directoryId(env)).fetch('https://probe/')
        const made = []
        for (const [n, {name, city, service, minutes}] of (await request.json()).entries()) {
          const partner = validPartner(new URLSearchParams({name, city, service, agree: 'yes'}), Date.now() + minutes * 60000)
          if (!partner) return new Response('their form refuses ' + city, {status: 400})
          const id = env.CHATS.idFromName('invented-thread-' + n).toString()
          await registry(env, {op: 'join', candidate: {...partner, id}})
          made.push({id, key: partner.key})
        }
        return Response.json(made)
      } }
    `,
  },
})

const PARTNERS = [
  { name: 'اسم سري أول', city: 'الجبيل', service: 'سباكة', minutes: 60 },
  { name: 'اسم سري ثان', city: 'جدة', service: 'نقل أثاث', minutes: 120 },
  // Written without the article, as people do: their own matching takes it for الخبر.
  { name: 'اسم سري ثالث', city: 'خبر', service: 'تنظيف', minutes: 90 },
  // In no list of ours: the directory has no way to hand it over.
  { name: 'اسم سري رابع', city: 'قرية الوهم', service: 'دهان', minutes: 60 },
  // Already gone by the time anyone reads.
  { name: 'اسم سري خامس', city: 'الرياض', service: 'كهرباء', minutes: -5 },
]

const noNetwork = () => {
  throw Error('a Worker tried to reach the network')
}
const workers = (options) => {
  const email = 'owner@tawallaha.test'
  const password = randomBytes(12).toString('hex')
  const token = randomBytes(24).toString('base64url')
  const { bound = true, vars = {}, readerVars = {} } = options
  return {
    email, password, token,
    list: [
      {
        name: 'web', modules: true, script: webScript, compatibilityDate: '2025-12-01',
        serviceBindings: { ADMIN: 'admin', ASSETS: () => new Response('public site') }, outboundService: noNetwork,
      },
      {
        name: 'admin', modules: true, script: adminScript, compatibilityDate: '2025-12-01',
        compatibilityFlags: ['nodejs_compat'], outboundService: noNetwork,
        durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
        serviceBindings: {
          ASSETS: () => new Response('console'),
          ...(bound ? { ADMIN_SOURCE: { name: mine.name, entrypoint: 'AdminRead' } } : {}),
        },
        bindings: {
          ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
          ADMIN_OWNER_SETUP: JSON.stringify({ email, digest: createHash('sha256').update(token).digest('base64url'), expiresAt: Date.now() + 3600000 }),
          ADMIN_SOURCE_SERVES: 'partners',
        },
      },
      {
        name: mine.name, modules: true, script: readerScript, compatibilityDate: mine.compatibility_date,
        compatibilityFlags: mine.compatibility_flags, outboundService: noNetwork,
        durableObjects: { [chats.name]: { className: chats.class_name, scriptName: chats.script_name, useSQLite: true } },
        bindings: { ...mine.vars, ...readerVars },
      },
      {
        name: theirs.name, modules: true, script: whatsappScript, compatibilityDate: theirs.compatibility_date,
        outboundService: noNetwork,
        durableObjects: { CHATS: { className: 'PilotChat', useSQLite: true } },
        bindings: { ...theirs.vars, ...vars },
      },
    ],
  }
}

async function deployment(options = {}) {
  const { email, password, token, list } = workers(options)
  const mf = new Miniflare({ workers: list })
  let cookie = ''
  const call = (path, body) =>
    mf.dispatchFetch(origin + '/api/admin/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'x-admin-request': '1', 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    })
  /** What must never be in a reply, filled in once partners exist. */
  const secrets = PARTNERS.map((p) => p.name).concat('invented-thread')
  const api = async (path, body) => {
    const reply = await call(path, body)
    const text = await reply.text()
    for (const secret of secrets) assert.ok(!text.includes(secret), `${path} carried ${secret}`)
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
  const session = await verified.json()

  const wa = await mf.getWorker(theirs.name)
  const seed = async (partners = PARTNERS) => {
    const reply = await wa.fetch('https://seed/', { method: 'POST', body: JSON.stringify(partners) })
    assert.equal(reply.status, 200, await reply.clone().text())
    for (const { id, key } of await reply.json()) secrets.push(id, key)
  }
  const probe = async () => (await wa.fetch('https://seed/probe')).json()
  const as = async (role) => assert.equal((await mf.dispatchFetch(origin + '/api/admin/__role?role=' + role)).status, 204)
  return { mf, api, as, session, seed, probe }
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

const UNAVAILABLE = { status: 503, body: { error: 'unavailable' } }
const NOT_CONNECTED = { status: 503, body: { error: 'not_connected' } }
const figure = async (api, key) => (await api('snapshot')).body.figures[key]

await scenario('partners written by WhatsApp reach the console: city, service and availability, and no more', {}, async (d) => {
  await d.seed()
  const reply = await d.api('list/partners', { sort: 'city' })
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  assert.equal(reply.body.partial, true)
  assert.deepEqual(
    reply.body.rows.map((r) => [r.city, r.services, r.available]).sort(),
    [['الجبيل', ['سباكة'], true], ['جدة', ['نقل أثاث'], true], ['خبر', ['تنظيف'], true]].sort(),
  )
  for (const row of reply.body.rows) assert.deepEqual(Object.keys(row).sort(), ['available', 'city', 'id', 'services'])
  assert.deepEqual((await d.api('list/partners', { filters: { city: 'جدة' } })).body.rows.map((r) => r.city), ['جدة'])
  // The same partner keeps the same id from one reading to the next.
  const ids = async () => (await d.api('list/partners', {})).body.rows.map((r) => r.id).sort()
  assert.deepEqual(await ids(), await ids())
})

await scenario('a part is never counted: no total on the home page, and individuals and requests stay unconnected', {}, async (d) => {
  await d.seed()
  assert.equal(d.session.unavailable.partners, undefined)
  for (const list of ['requests', 'users']) {
    assert.equal(d.session.unavailable[list], 'not_connected', list)
    assert.deepEqual(await d.api('list/' + list, {}), NOT_CONNECTED, list)
  }
  assert.deepEqual(await d.api('requests/rq_abcd'), NOT_CONNECTED)
  const figures = (await d.api('snapshot')).body.figures
  for (const key of ['partners', 'availablePartners']) assert.deepEqual(figures[key], { state: 'partial' }, key)
  for (const key of ['requests', 'open', 'newUsers']) assert.deepEqual(figures[key], { state: 'not_connected' }, key)
})

await scenario('reading copies and changes nothing: the only command is list, naming no one', {}, async (d) => {
  await d.seed()
  const before = await d.probe()
  await d.api('list/partners', {})
  await d.api('snapshot')
  const after = await d.probe()
  assert.deepEqual([after.stored, after.alarm], [before.stored, before.alarm])
  const reads = after.seen.filter((c) => c.op !== 'join')
  assert.ok(reads.length >= 2)
  for (const command of reads) assert.deepEqual([command.op, command.owner, Object.keys(command).length], ['list', '', 3])
})

await scenario('roles: those who may see partners do; the others are refused and the directory is not read', {}, async (d) => {
  await d.seed()
  const reads = async () => (await d.probe()).seen.filter((c) => c.op === 'list').length
  for (const role of ['finance', 'support']) {
    await d.as(role)
    assert.equal((await d.api('list/partners', {})).status, 403, role)
  }
  assert.equal(await reads(), 0)
  // The home page's counts are open to every role there is, as before; from a part there is none to give.
  await d.as('finance')
  assert.deepEqual(await figure(d.api, 'partners'), { state: 'partial' })
  for (const role of ['general_manager', 'ops_manager', 'ops_agent', 'partner_manager', 'quality', 'viewer']) {
    await d.as(role)
    assert.equal((await d.api('list/partners', {})).body.rows?.length, 3, role)
  }
})

await scenario('nothing public reaches the reader or the directory', {}, async (d) => {
  await d.seed()
  assert.equal(await (await d.mf.dispatchFetch(origin + '/v1/partners')).text(), 'public site')
  const own = await (await d.mf.getWorker(mine.name)).fetch('https://anyone/v1/partners')
  assert.deepEqual([own.status, await own.text()], [404, ''])
  // The API answers a stranger before it reads anything.
  const read = async () => (await d.probe()).seen.filter((c) => c.op === 'list').length
  const before = await read()
  assert.equal((await d.mf.dispatchFetch(origin + '/api/admin/snapshot', { headers: { origin, 'x-admin-request': '1' } })).status, 401)
  assert.equal(await read(), before)
})

await scenario('an empty directory is an empty part, not a zero', {}, async (d) => {
  const reply = await d.api('list/partners', {})
  assert.deepEqual([reply.status, reply.body.rows, reply.body.partial], [200, [], true])
  assert.deepEqual(await figure(d.api, 'partners'), { state: 'partial' })
})

for (const [name, options] of [
  ['the partner network is off', { vars: { PARTNER_NETWORK: 'off' } }],
  ['the reader is configured for another number', { readerVars: { PHONE_ID: '1' } }],
  ['the reader is missing its ids', { readerVars: { WABA_ID: '' } }],
])
  await scenario(`no directory (${name}): sign-in works, partners are unavailable and show no number`, options, async (d) => {
    assert.equal(d.session.role, 'owner')
    assert.deepEqual(await d.api('list/partners', {}), UNAVAILABLE)
    assert.deepEqual(await figure(d.api, 'partners'), { state: 'failed' })
    assert.equal((await d.api('session')).status, 200)
  })

await scenario('without the binding, partners read as not connected', { bound: false }, async (d) => {
  assert.equal(d.session.unavailable.partners, 'not_connected')
  assert.deepEqual(await d.api('list/partners', {}), NOT_CONNECTED)
  assert.deepEqual(await figure(d.api, 'partners'), { state: 'not_connected' })
})
