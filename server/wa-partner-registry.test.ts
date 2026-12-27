// TA-15: the original partner registry behind the private entrypoint. Synthetic data only.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  registryFound,
  registryRegistered,
  type RegistryRegister,
} from '../shared/contracts/partner/registry'
import {
  A,
  B,
  bundle,
  CUSTOMER,
  hour,
  list,
  PROXY,
  seed,
  sleep,
  until,
  world,
  type World,
} from './wa-partner-harness'

const REGISTRY = 'registry/11/22'
const EMAIL = 'new@demo.example'
const day = 24 * hour

const open = (t: TestContext, over: Record<string, string> = {}, portal = PROXY) =>
  world(t, { PARTNER_REGISTRATION: 'on', ...over }, portal)

const form = (over: Partial<RegistryRegister> = {}) => ({
  key: 'key-1',
  email: EMAIL,
  type: 'company',
  name: 'ورشة النور',
  city: 'الرياض',
  service: 'صيانة مكيفات',
  consent: true,
  ...over,
})

async function find(w: World, email = EMAIL) {
  const r = await w.call('partner/find', { email })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return registryFound.parse(r.body)
}
async function register(w: World, over: Partial<RegistryRegister> = {}) {
  const r = await w.call('partner/register', form(over))
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return registryRegistered.parse(r.body).partner
}
async function refusedRegister(w: World, body: unknown, status: number, error: string) {
  const r = await w.call('partner/register', body)
  assert.deepEqual([r.status, r.body], [status, { error }])
}
const burst = async (w: World, bodies: unknown[]) =>
  (await (
    await w.gate.fetch('https://wa.internal/burst/partner/register', {
      method: 'POST',
      body: JSON.stringify(bodies),
    })
  ).json()) as { status: number; body: any }[]

/** A saved WhatsApp partner account as the web form leaves it: its email was only typed. */
const account = (email: string) => ({
  name: 'ورشة أ',
  city: 'الرياض',
  service: 'فني تكييف',
  email,
  expires: Date.now() + 90 * day,
})
/** An account saved earlier, then the next time its room wakes. */
async function olderAccount(w: World, number: string, email: string) {
  await w.writeRaw(w.room(number), 'partner-account', account(email))
  await w.wake(number)
  await sleep(300)
}

/** The real web flow: typed email, phone proven by a WhatsApp code, then the private dashboard. */
async function web(w: World, phone: string) {
  const post = (url: string, fields: Record<string, string>, origin = 'https://pilot.example') =>
    w.mf.dispatchFetch(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const dashboard = async (fields: Record<string, string>) => {
    const started = await post('https://pilot.example/partners/access', fields, 'https://tawallaha.com')
    assert.equal(started.status, 200)
    const chat = (await started.text()).match(/https:\/\/wa.me\/966530999475\?text=[^"]+/)![0]
    const n = w.texts(phone).length
    await w.say(phone, new URL(chat).searchParams.get('text')!)
    await until(async () => w.texts(phone).length > n, 'private link')
    await w.settle(phone)
    return w
      .texts(phone)
      .at(-1)!
      .match(/https:\/\/pilot.example\/partner\/\S+/)![0]
  }
  return { post, dashboard }
}
const joining = (phone: string, email: string) => ({
  mode: 'join',
  name: 'ورشة النور',
  city: 'الرياض',
  service: 'صيانة مكيفات',
  email,
  phone: '+' + phone,
  save: 'yes',
})
const activate = {
  action: 'activate',
  agree: 'yes',
  name: 'ورشة النور',
  city: 'الرياض',
  service: 'صيانة مكيفات',
}

test('TA-15 a proven address registers once and is then found', async (t) => {
  const w = await open(t)
  assert.deepEqual(await find(w), { partner: null, listed: false })
  const partner = await register(w)
  assert.match(partner.id, /^p_[a-f0-9]{32}$/)
  assert.deepEqual(
    { ...partner, id: '' },
    {
      id: '',
      email: EMAIL,
      type: 'company',
      name: 'ورشة النور',
      city: 'الرياض',
      service: 'صيانة مكيفات',
    },
  )
  assert.deepEqual(await find(w), { partner, listed: false })
})

test('TA-15 a key applies once; another key or address cannot add a second partner', async (t) => {
  const w = await open(t)
  const partner = await register(w)
  assert.deepEqual(await register(w), partner)
  assert.deepEqual(await register(w, { name: 'اسم آخر' }), partner)
  await refusedRegister(w, form({ key: 'key-2' }), 409, 'already_registered')
  await refusedRegister(w, form({ email: 'else@demo.example' }), 422, 'invalid')
  assert.deepEqual(await find(w, 'else@demo.example'), { partner: null, listed: false })
})

test('TA-15 six different keys at once make one partner', async (t) => {
  const w = await open(t)
  const replies = await burst(
    w,
    [1, 2, 3, 4, 5, 6].map((n) => form({ key: 'key-' + n })),
  )
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409])
  assert.ok(replies.every((r) => r.status === 200 || r.body.error === 'already_registered'))
  assert.equal((await find(w)).partner!.id, replies.find((r) => r.status === 200)!.body.partner.id)
})

test('TA-15 the same key sent six times at once answers one partner', async (t) => {
  const w = await open(t)
  const replies = await burst(w, Array(6).fill(form()))
  assert.deepEqual(
    replies.map((r) => r.status),
    Array(6).fill(200),
  )
  assert.equal(new Set(replies.map((r) => r.body.partner.id)).size, 1)
})

test('TA-15 partners stay apart, and no number is stored or answered', async (t) => {
  const w = await open(t)
  const first = await register(w)
  const second = await register(w, { key: 'key-2', email: 'two@demo.example', name: 'ورشة ب' })
  assert.notEqual(first.id, second.id)
  assert.deepEqual((await find(w)).partner, first)
  assert.deepEqual((await find(w, 'two@demo.example')).partner, second)
  const stored = await w.raw(w.named(REGISTRY))
  assert.doesNotMatch(Object.keys(stored).join(), /demo\.example|key-1/)
  assert.doesNotMatch(JSON.stringify([first, second]), /9665\d{8}/)
})

// ---- TA-17: an address only typed on a WhatsApp account says nothing about its owner ----

const TYPED = 'typed@demo.example'
/** A partner joins on the website and WhatsApp, typing an address nobody checks. */
async function joinByWeb(w: World, phone: string, email: string) {
  const site = await web(w, phone)
  const link = await site.dashboard(joining(phone, email))
  assert.equal((await site.post(link, activate)).status, 201)
  return site
}
async function deleteByWeb(site: Awaited<ReturnType<typeof web>>, phone: string, email: string) {
  const link = await site.dashboard({ mode: 'login', email, phone })
  assert.match(await (await site.post(link, { action: 'delete', confirm: 'yes' })).text(), /حذفت/)
}

test('TA-17 an address typed on a WhatsApp account does not keep its proven owner from registering', async (t) => {
  const w = await open(t)
  await joinByWeb(w, A, 'Typed@Demo.example')
  const account = await w.raw(w.room(A), 'partner-account')
  assert.equal(account.email, TYPED)
  assert.deepEqual(await find(w, TYPED), { partner: null, listed: false })
  const partner = await register(w, { email: TYPED })
  assert.deepEqual(await find(w, TYPED), { partner, listed: false })
  assert.deepEqual(await w.raw(w.room(A), 'partner-account'), account, 'nothing merged into it')
  assert.doesNotMatch(JSON.stringify(partner), /9665\d{8}/)
})

test('TA-17 the registry answers alike whether or not an account carries the address', async (t) => {
  const w = await open(t)
  await olderAccount(w, A, 'old@demo.example')
  assert.deepEqual(await find(w, 'old@demo.example'), await find(w, 'never@demo.example'))
  const taken = await w.call('partner/register', form({ email: 'old@demo.example' }))
  const free = await w.call('partner/register', form({ key: 'key-2', email: 'never@demo.example' }))
  assert.deepEqual([taken.status, free.status], [200, 200])
  assert.deepEqual(
    { ...taken.body.partner, id: '', email: '' },
    { ...free.body.partner, id: '', email: '' },
  )
  const closed = await world(t)
  await olderAccount(closed, A, 'old@demo.example')
  const answers = []
  for (const email of ['old@demo.example', 'never@demo.example']) {
    const r = await closed.call('partner/register', form({ email }))
    answers.push([r.status, r.body])
  }
  assert.deepEqual(answers[0], answers[1])
})

test('TA-17 older accounts stay as they were, and the registry keeps nothing about them', async (t) => {
  const w = await open(t)
  await w.writeRaw(w.room(A), 'partner-account', account(EMAIL))
  await w.writeRaw(w.room(B), 'partner-account', account(EMAIL))
  const before = [await w.raw(w.room(A)), await w.raw(w.room(B))]
  await w.wake(A)
  await w.wake(B)
  await sleep(600)
  assert.deepEqual([await w.raw(w.room(A)), await w.raw(w.room(B))], before)
  assert.deepEqual(await w.raw(w.named(REGISTRY)), {})
  await register(w)
  assert.deepEqual([await w.raw(w.room(A)), await w.raw(w.room(B))], before)
  const stored = JSON.stringify(await w.raw(w.named(REGISTRY)))
  for (const number of [A, B]) assert.ok(!stored.includes(w.roomId(number)), 'no conversation id')
})

test('TA-17 a WhatsApp account is saved and deleted without asking the registry', async (t) => {
  const w = await open(t)
  await w.named(REGISTRY).fetch('https://test.internal/fail', { method: 'POST', body: '/registry' })
  const site = await joinByWeb(w, A, TYPED)
  assert.deepEqual(Object.keys(await w.raw(w.room(A), 'partner-account')).sort(), [
    'city',
    'email',
    'expires',
    'name',
    'service',
  ])
  await deleteByWeb(site, A, TYPED)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
  assert.deepEqual(await w.raw(w.named(REGISTRY)), {})
})

test('TA-17 deleting a WhatsApp account leaves the registered partner with the same address', async (t) => {
  const w = await open(t)
  const partner = await register(w)
  const site = await joinByWeb(w, A, EMAIL)
  await deleteByWeb(site, A, EMAIL)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
  assert.deepEqual(await find(w), { partner, listed: false })
  assert.deepEqual(await register(w), partner)
  await refusedRegister(w, form({ key: 'key-2' }), 409, 'already_registered')
})

test('TA-17 registrations racing accounts that carry the address make one partner', async (t) => {
  const w = await open(t)
  await olderAccount(w, B, EMAIL)
  const site = await web(w, A)
  const link = await site.dashboard(joining(A, EMAIL))
  const [activated, replies] = await Promise.all([
    site.post(link, activate),
    burst(
      w,
      [1, 2, 3, 4, 5, 6].map((n) => form({ key: 'key-' + n })),
    ),
  ])
  assert.equal(activated.status, 201)
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409])
  assert.ok(replies.every((r) => r.status === 200 || r.body.error === 'already_registered'))
  const won = replies.find((r) => r.status === 200)!.body.partner
  const [again] = await Promise.all([
    burst(w, Array(4).fill(form({ key: 'key-' + (replies.findIndex((r) => r.status === 200) + 1) }))),
    deleteByWeb(site, A, EMAIL),
  ])
  assert.deepEqual(new Set(again.map((r) => r.body.partner.id)), new Set([won.id]))
  assert.deepEqual((await find(w)).partner, won)
})

test('TA-17 listings left by the earlier code neither block a registration nor linger', async (t) => {
  const w = await open(t)
  const registry = w.named(REGISTRY)
  const listing = async (email: string) => {
    const bytes = createHash('sha256').update('tawallaha/partner-email/v1\n' + email)
    await w.writeRaw(registry, 'email/' + bytes.digest('hex'), {
      chats: { [w.roomId(A)]: Date.now() + 90 * day },
    })
  }
  await listing(EMAIL)
  await listing('idle@demo.example')
  assert.deepEqual(await find(w), { partner: null, listed: false })
  await register(w)
  await registry.fetch('https://test.internal/wake', { method: 'POST' })
  await until(
    async () => !JSON.stringify(await w.raw(registry)).includes(w.roomId(A)),
    'old listings removed',
  )
  assert.equal((await find(w)).partner!.email, EMAIL)
})

test('TA-15 expired registry records are removed, and the address is free again', async (t) => {
  const w = await open(t)
  await register(w)
  const registry = w.named(REGISTRY)
  for (const [key, value] of Object.entries<any>(await w.raw(registry))) {
    if (value.partner) value.partner.expires = Date.now() - 1
    else value.expires = Date.now() - 1
    await w.writeRaw(registry, key, value)
  }
  await registry.fetch('https://test.internal/wake', { method: 'POST' })
  await until(async () => !Object.keys(await w.raw(registry)).length, 'swept')
  assert.deepEqual(await find(w), { partner: null, listed: false })
})

test('TA-15 registration stays closed until the owner turns it on; lookups still answer', async (t) => {
  const w = await world(t)
  await olderAccount(w, A, 'old@demo.example')
  const r = await w.call('partner/register', form())
  assert.deepEqual([r.status, r.body], [503, null])
  assert.deepEqual(await find(w), { partner: null, listed: false })
  assert.deepEqual(await find(w, 'old@demo.example'), { partner: null, listed: false })
})

test('TA-15 only the contract is accepted, with the rules WhatsApp partners already follow', async (t) => {
  const w = await open(t)
  for (const bad of [
    { ...form(), consent: false },
    { ...form(), phone: '966500000001' },
    form({ email: 'not-an-email' }),
    form({ name: 'ورشة 0501234567' }),
    form({ service: 'واحد اثنان ثلاثة أربعة خمسة' }),
    '{',
  ])
    await refusedRegister(w, bad, 422, 'invalid')
  assert.deepEqual(await find(w), { partner: null, listed: false })
  assert.equal((await w.call('partner/find', {}, 'GET')).status, 404)
  assert.equal((await w.call('partner/delete', { email: EMAIL })).status, 404)
  const off = await open(t, { PARTNER_NETWORK: 'off' })
  assert.equal((await off.call('partner/find', { email: EMAIL })).status, 503)
  assert.equal((await off.call('partner/register', form())).status, 503)
})

test('TA-15 nothing on the public address reaches the registry, and the portal list is unchanged', async (t) => {
  const w = await open(t)
  await register(w)
  for (const path of ['/v1/partner/find', '/v1/partner/register', '/registry', '/partner/find']) {
    const r = await w.mf.dispatchFetch('https://pilot.example' + path, {
      method: 'POST',
      body: JSON.stringify({ email: EMAIL }),
    })
    assert.equal(r.status, 404, path)
  }
  await seed(w)
  assert.equal((await list(w, A)).length, 1)
  assert.equal((await w.read(CUSTOMER)).collection.offers.length, 0)
})

/** The portal's own registry connector, from this tree once merged, else from its branch commit. */
function portalSources(t: TestContext) {
  if (existsSync('server/partner/registry.ts')) return resolve('.')
  const dir = mkdtempSync(join(tmpdir(), 'ta15-portal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  try {
    const tar = execFileSync(
      'git',
      ['archive', 'f9a3dd5', 'server/partner', 'shared/contracts/partner'],
      { maxBuffer: 1 << 25, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
  } catch {
    return
  }
  return dir
}
const PORTAL = `
import { bindingRegistry } from './server/partner/registry'
export default { async fetch(req, env) {
  const { op, arg, lose } = await req.json()
  const registry = bindingRegistry({ async fetch(url, init) {
    const r = await env.WHATSAPP.fetch(url, init)
    if (lose) { await r.text(); throw new Error('reply lost') }
    return r
  } })
  try { return Response.json({ ok: await registry[op](arg) }) }
  catch (e) { return Response.json({ code: e.code ?? 'unknown', reason: e.message }) }
} }`

test('TA-15 registry.ts from the portal branch finds and registers through the entrypoint', async (t) => {
  const dir = portalSources(t)
  if (!dir) return t.skip('commit f9a3dd5 is not in this clone')
  const script = await bundle({
    stdin: { contents: PORTAL, resolveDir: dir, loader: 'ts' },
    nodePaths: [resolve('node_modules')],
  })
  const w = await open(t, {}, script)
  const portal = async (op: 'find' | 'register', arg: unknown, lose = false) =>
    (await (
      await w.gate.fetch('https://portal.example/', {
        method: 'POST',
        body: JSON.stringify({ op, arg, lose }),
      })
    ).json()) as any
  assert.deepEqual((await portal('find', EMAIL)).ok, { partner: null, listed: false })
  assert.equal((await portal('register', form(), true)).code, 'unknown')
  const partner = (await portal('register', form())).ok
  assert.deepEqual((await portal('find', EMAIL)).ok, { partner, listed: false })
  const second = await portal('register', form({ key: 'key-2' }))
  assert.deepEqual([second.code, second.reason], ['conflict', 'already_registered'])
  await olderAccount(w, A, 'typed@demo.example')
  assert.deepEqual((await portal('find', 'typed@demo.example')).ok, { partner: null, listed: false })
  const typed = (await portal('register', form({ key: 'key-3', email: 'typed@demo.example' }))).ok
  assert.equal(typed.email, 'typed@demo.example')
  assert.notEqual(typed.id, partner.id)

  // A WhatsApp account typing the address is opened while the portal registers it, then deleted.
  const email = 'race@demo.example'
  const site = await web(w, B)
  const link = await site.dashboard(joining(B, email))
  const [activated, ...replies] = await Promise.all([
    site.post(link, activate),
    ...[1, 2, 3, 4].map((n) => portal('register', form({ key: 'race-' + n, email }))),
  ])
  assert.equal(activated.status, 201)
  const won = replies.filter((r) => r.ok)
  assert.equal(won.length, 1)
  assert.ok(replies.every((r) => r.ok || (r.code === 'conflict' && r.reason === 'already_registered')))
  const [again] = await Promise.all([portal('find', email), deleteByWeb(site, B, email)])
  assert.deepEqual(again.ok, { partner: won[0].ok, listed: false })
  assert.deepEqual((await portal('find', email)).ok, { partner: won[0].ok, listed: false })
  assert.equal(await w.raw(w.room(B), 'partner-account'), null)
})
