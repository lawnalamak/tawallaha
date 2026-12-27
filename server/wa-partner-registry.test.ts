// TA-15: the original partner registry behind the private entrypoint. Synthetic data only.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
const account = (email: string, expires = Date.now() + 90 * day) => ({
  name: 'ورشة أ',
  city: 'الرياض',
  service: 'فني تكييف',
  email,
  expires,
})
/** An account saved before this code existed, then the next time its room wakes. */
async function olderAccount(w: World, number: string, email: string, expires?: number) {
  await w.writeRaw(w.room(number), 'partner-account', account(email, expires))
  await w.wake(number)
  await until(async () => !!(await w.raw(w.room(number), 'partner-account'))?.listed, 'account listed')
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

test('TA-15 an email typed into a WhatsApp account is listed, never a login or a new partner', async (t) => {
  const w = await open(t)
  const site = await web(w, A)
  const link = await site.dashboard(joining(A, 'Typed@Demo.example'))
  assert.deepEqual(await find(w, 'typed@demo.example'), { partner: null, listed: false })
  assert.equal((await site.post(link, activate)).status, 201)
  assert.deepEqual(await find(w, 'typed@demo.example'), { partner: null, listed: true })
  await refusedRegister(w, form({ email: 'typed@demo.example' }), 409, 'possible_duplicate')

  const again = await site.dashboard({ mode: 'login', email: 'typed@demo.example', phone: A })
  assert.match(await (await site.post(again, { action: 'delete', confirm: 'yes' })).text(), /حذفت/)
  assert.deepEqual(await find(w, 'typed@demo.example'), { partner: null, listed: false })
  await register(w, { email: 'typed@demo.example' })
})

test('TA-15 deleting one of two accounts with an email leaves it listed', async (t) => {
  const w = await open(t)
  await olderAccount(w, B, 'shared@demo.example')
  const site = await web(w, A)
  const link = await site.dashboard(joining(A, 'shared@demo.example'))
  assert.equal((await site.post(link, activate)).status, 201)
  const again = await site.dashboard({ mode: 'login', email: 'shared@demo.example', phone: A })
  await site.post(again, { action: 'delete', confirm: 'yes' })
  assert.equal((await find(w, 'shared@demo.example')).listed, true)
})

test('TA-15 an account from before this code is listed the next time its room wakes', async (t) => {
  const w = await open(t)
  await olderAccount(w, A, 'old@demo.example')
  assert.deepEqual(await find(w, 'old@demo.example'), { partner: null, listed: true })
  await refusedRegister(w, form({ email: 'old@demo.example' }), 409, 'possible_duplicate')
})

test('TA-15 an expired account no longer lists its email', async (t) => {
  const w = await open(t)
  await olderAccount(w, A, 'brief@demo.example', Date.now() + 1500)
  assert.equal((await find(w, 'brief@demo.example')).listed, true)
  await sleep(1700)
  assert.equal((await find(w, 'brief@demo.example')).listed, false)
})

test('TA-15 a message arriving while an older account is being listed is not lost', async (t) => {
  const w = await open(t)
  await seed(w)
  await w.writeRaw(w.room(A), 'partner-account', account('old@demo.example'))
  const gate = await w.holdNamed(REGISTRY, '/registry')
  await w.say(A, 'وقف استقبال الطلبات')
  await gate.reached()
  await w.say(A, 'مرحبا')
  await gate.release()
  await w.settle(A)
  assert.equal(w.texts(A).length, 2)
  assert.equal((await w.raw(w.room(A), 'partner-account')).listed, true)
})

test('TA-15 a message arriving while an idle room is being listed is answered', async (t) => {
  const w = await open(t)
  await seed(w)
  await w.say(A, 'مرحبا')
  await w.settle(A)
  await w.writeRaw(w.room(A), 'partner-account', account('old@demo.example'))
  const gate = await w.holdNamed(REGISTRY, '/registry')
  await w.wake(A)
  await gate.reached()
  await w.say(A, 'وقف استقبال الطلبات')
  await gate.release()
  await w.settle(A)
  assert.equal(w.texts(A).length, 2)
})

test('TA-15 an account removed while being listed stays removed and unlisted', async (t) => {
  const w = await open(t)
  await w.writeRaw(w.room(A), 'partner-account', account('old@demo.example'))
  const gate = await w.holdNamed(REGISTRY, '/registry')
  await w.wake(A)
  await gate.reached()
  await w.writeRaw(w.room(A), 'partner-account', null)
  await gate.release()
  await sleep(500)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
  assert.equal((await find(w, 'old@demo.example')).listed, false)
})

test('TA-15 a failed listing is tried again, and the account is never lost', async (t) => {
  const w = await open(t)
  const fail = (path: string) =>
    w.named(REGISTRY).fetch('https://test.internal/fail', { method: 'POST', body: path })
  await fail('/registry')
  await w.writeRaw(w.room(A), 'partner-account', account('old@demo.example'))
  await w.wake(A)
  await sleep(500)
  const kept = await w.raw(w.room(A), 'partner-account')
  assert.deepEqual([kept.email, kept.listed], ['old@demo.example', undefined])
  await fail('')
  await w.wake(A)
  await until(async () => !!(await w.raw(w.room(A), 'partner-account')).listed, 'listed')
  assert.equal((await find(w, 'old@demo.example')).listed, true)
})

test('TA-15 a registered partner stays found when its email is also typed on an account', async (t) => {
  const w = await open(t)
  const partner = await register(w)
  await olderAccount(w, A, EMAIL)
  assert.deepEqual(await find(w), { partner, listed: true })
  await refusedRegister(w, form({ key: 'key-2' }), 409, 'already_registered')
  assert.deepEqual(await register(w), partner)
  assert.equal((await w.raw(w.room(A), 'partner-account')).email, EMAIL)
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
  assert.deepEqual(await find(w, 'old@demo.example'), { partner: null, listed: true })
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
      ['archive', '4c46539', 'server/partner', 'shared/contracts/partner'],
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
  if (!dir) return t.skip('commit 4c46539 is not in this clone')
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
  const typed = await portal('register', form({ key: 'key-3', email: 'typed@demo.example' }))
  assert.deepEqual([typed.code, typed.reason], ['conflict', 'possible_duplicate'])
  assert.deepEqual((await portal('find', 'typed@demo.example')).ok, { partner: null, listed: true })
})
