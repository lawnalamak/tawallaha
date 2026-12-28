// What the two binding checks beside this file share: the console signed in inside workerd, a switch on its private
// binding, and what "no number on the screen" means. Miniflare and esbuild are taken from the folder given (see
// ops/admin/README.md). Nothing here reaches the network.
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseJsonc } from './staging-rules.mjs'

export const server = fileURLToPath(new URL('..', import.meta.url))
export const origin = 'https://tawallaha.com'
export const jsonc = async (path) => parseJsonc(await readFile(path, 'utf8'))

export function toolsIn(folder = server + '../../../../ops/admin') {
  const tools = resolve(folder)
  const require = createRequire(tools + '/package.json')
  const { build } = require('esbuild')
  const { Miniflare } = require('miniflare')
  const bundle = async (options) =>
    (await build({
      bundle: true, write: false, format: 'esm', external: ['node:*', 'cloudflare:*'], nodePaths: [tools + '/node_modules'],
      ...options,
    })).outputFiles[0].text
  return { bundle, Miniflare, modules: tools + '/node_modules' }
}

export const noNetwork = () => {
  throw Error('a Worker tried to reach the network')
}

/** Stands on the console's private binding, to break it in the ways a binding breaks. */
const WIRE = `
import {WorkerEntrypoint} from 'cloudflare:workers'
let mode = 'up'
export class Wire extends WorkerEntrypoint {
  async fetch(request) {
    if (mode === 'up') return this.env.READER.fetch(request)
    if (mode === 'throws') throw new Error('the reader is gone')
    if (mode === 'hangs') return new Promise((resolve) => setTimeout(() => resolve(new Response(null)), 30000))
    if (mode === 'page') return new Response('<!doctype html><p>another Worker', {headers: {'content-type': 'text/html'}})
    if (mode === 'empty') return Response.json({})
    if (mode === 'redirect') return Response.redirect('https://elsewhere.example/', 302)
    return new Response(null, {status: Number(mode)})
  }
}
export default {fetch(request) {
  mode = new URL(request.url).searchParams.get('mode')
  return new Response(null, {status: 204})
}}
`

/** An invented owner to activate, and the two secrets the console needs, made for this run only. */
export function ownerSetup() {
  const email = 'owner@tawallaha.test'
  const password = randomBytes(12).toString('hex')
  const token = randomBytes(24).toString('base64url')
  return {
    owner: { email, password, token },
    bindings: {
      ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
      ADMIN_OWNER_SETUP: JSON.stringify({ email, digest: createHash('sha256').update(token).digest('base64url'), expiresAt: Date.now() + 3600000 }),
    },
  }
}

/** The console and its switch, in front of a reader named `reader`. `bound: false` is the console with no binding. */
export async function consoleWorkers({ bundle }, { reader, bound = true, serves = 'requests,users,partners,requestDetail' }) {
  const { owner, bindings } = ownerSetup()
  const script = await bundle({ entryPoints: [server + 'host.ts'] })
  const workers = [
    {
      name: 'admin', modules: true, script, compatibilityDate: '2025-12-01', compatibilityFlags: ['nodejs_compat'],
      outboundService: noNetwork, durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
      serviceBindings: {
        ASSETS: () => new Response('console'),
        ...(bound ? { ADMIN_SOURCE: { name: 'wire', entrypoint: 'Wire' } } : {}),
      },
      bindings: { ...bindings, ADMIN_SOURCE_SERVES: serves },
    },
    {
      name: 'wire', modules: true, script: WIRE, compatibilityDate: '2025-12-01', outboundService: noNetwork,
      serviceBindings: { READER: { name: reader, entrypoint: 'AdminRead' } },
    },
  ]
  return { workers, owner }
}

/** The owner, activated and signed in. Every reply is checked against `secrets`. */
export async function signedIn(mf, { email, password, token }, secrets = []) {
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
    for (const secret of secrets) assert.ok(!text.includes(secret), `${path} carried what was never to leave: ${secret}`)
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
  const cut = async (mode) =>
    assert.equal((await (await mf.getWorker('wire')).fetch('https://wire/?mode=' + mode)).status, 204)
  return { api, cut }
}

export const LISTS = ['requests', 'users', 'partners']
/** The queue of requests needing action, as the console asks for it. */
export const QUEUE = { filters: { status: 'stuck,needs_human' }, sort: 'attentionSince', dir: 'asc' }

/** Which figures of the home page are numbers. */
export function numbers(overview) {
  const figures = Object.entries(overview.figures).filter(([, figure]) => figure.state === 'ok' || 'value' in figure)
  return [...figures.map(([key]) => key), ...['daily', 'statusMix'].filter((key) => overview[key].state === 'ok')]
}

/**
 * The binding is down: every screen says so and none carries a number, a row or a zero.
 * `reason` is what the lists in `lists` answer: `unavailable`, or `not_connected`.
 */
export async function assertNothingShown(api, reason, requestId, lists = LISTS) {
  const overview = await api('snapshot')
  assert.equal(overview.status, 200, 'the home page still opens')
  assert.deepEqual(numbers(overview.body), [], 'a number is shown while the source is down')
  assert.equal(overview.body.asOf, null, 'nothing was read, so nothing has an age')
  const down = { status: 503, body: { error: reason } }
  for (const list of lists) assert.deepEqual(await api('list/' + list, {}), down, list)
  assert.deepEqual(await api('list/requests', QUEUE), down, 'the queue')
  assert.deepEqual(await api('requests/' + requestId), down, 'one request')
}

/** The console and reader exactly as the settings in isolated/ bind them: the events door, no CHATS. */
export async function isolated({ bundle }) {
  const folder = server + 'test/isolated/'
  const files = await Promise.all([jsonc(folder + 'console.jsonc'), jsonc(folder + 'reader.jsonc')])
  const scripts = await Promise.all(files.map((file) => bundle({ entryPoints: [resolve(folder, file.main)] })))
  const [site, reader] = files
  const worker = (file, script, { services = {}, bindings = {} } = {}) => ({
    name: file.name, modules: true, script, compatibilityDate: file.compatibility_date,
    compatibilityFlags: file.compatibility_flags, outboundService: noNetwork,
    durableObjects: Object.fromEntries(file.durable_objects.bindings.map((b) =>
      [b.name, { className: b.class_name, useSQLite: true, ...(b.script_name && { scriptName: b.script_name }) }])),
    serviceBindings: {
      ...Object.fromEntries((file.services ?? []).map((s) => [s.binding, { name: s.service, entrypoint: s.entrypoint }])), ...services,
    },
    bindings: { ...file.vars, ...bindings },
  })
  /** Fresh Workers for one deployment, and the owner to sign in to it. */
  function workers() {
    const { owner, bindings } = ownerSetup()
    return { owner, list: [worker(site, scripts[0], { services: { ASSETS: () => new Response('console') }, bindings }), worker(reader, scripts[1])] }
  }
  return { site, reader, workers }
}

/** Test builds only: the console's entry with a route that changes the one account's role. */
export const consoleWithRoles = ({ bundle }) =>
  bundle({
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
              for (const [id, staff] of await tx.entries('staff')) await tx.put('staff', id, {...staff, role: url.searchParams.get('role')})
            })
            return new Response(null, {status: 204})
          }
        }
        export default worker
      `,
    },
  })

/** What each role is answered about the index in use. The one account is the owner again afterwards. */
export async function indexTold(mf, api) {
  const told = {}
  for (const role of ['general_manager', 'support', 'viewer', 'owner']) {
    assert.equal((await mf.dispatchFetch(origin + '/api/admin/__role?role=' + role)).status, 204)
    const { status, body } = await api('index')
    assert.equal(status, 200, role)
    told[role] = body
  }
  return told
}

/** The owner is told why the import is stopped; the others who may see the list are not, and see a part. */
export async function toldOwnerOnly(mf, api, reason, never = []) {
  const asRole = async (role) => assert.equal((await mf.dispatchFetch(origin + '/api/admin/__role?role=' + role)).status, 204)
  const answers = [await api('list/users', {}), await api('snapshot')]
  for (const { body } of answers) assert.equal(body.stopped?.reason, reason)
  for (const role of ['general_manager', 'support', 'viewer']) {
    await asRole(role)
    const list = await api('list/users', {})
    const home = await api('snapshot')
    assert.deepEqual([list.body.partial, list.body.stopped, home.body.stopped], [true, undefined, undefined], role)
    assert.ok(!JSON.stringify([list.body, home.body]).includes('sr_'), role + ' was given a producer identity')
    for (const word of never) assert.ok(!JSON.stringify([list.body, home.body]).includes(word), role + ' was given ' + word)
  }
  await asRole('owner')
  return answers[0].body.stopped
}
