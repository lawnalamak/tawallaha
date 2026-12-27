// TA-13: the WhatsApp side of shared/contracts/partner/whatsapp.ts, inside workerd.
// Rooms are seeded directly. Nothing leaves the machine: Graph is intercepted and counted.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build, type BuildOptions } from 'esbuild'
import { Miniflare } from 'miniflare'
import { waApplied, waList, waOne } from '../shared/contracts/partner/whatsapp'

const A = '966500000001'
const B = '966500000002'
const OUTSIDE = '966500000009'
const CUSTOMER = '966511111111'
const hour = 3600000
const hex = (c: string) => c.repeat(32)
const settings = {
  WABA_ID: '11',
  PHONE_ID: '22',
  META_APP_SECRET: 'fixture-sign',
  WA_VERIFY_TOKEN: 'fixture-verify',
  WA_ACCESS_TOKEN: 'fixture-wa',
  OPENAI_API_KEY: 'fixture-openai',
  OPENAI_MODEL: 'test',
  GRAPH_VERSION: 'v24.0',
  PILOT: 'on',
  PILOT_SENDERS: A + ',' + B,
  REPLY_MODE: 'assistant',
  PARTNER_NETWORK: 'on',
  TASKS_ORIGIN: 'https://pilot.example',
}

const bundle = async (options: BuildOptions) =>
  (await build({ bundle: true, write: false, format: 'esm', target: 'es2022', ...options }))
    .outputFiles![0].text

/** The real worker, plus a test-only door to put and read a room's record. */
const SEEDED = `
import worker, { PilotChat, partnerRequests } from './server/wa/worker'
export default worker
export { partnerRequests }
export class Seeded extends PilotChat {
  constructor(state, env) { super(state, env); this.store = state.storage }
  async fetch(req) {
    const url = new URL(req.url)
    if (url.hostname !== 'test.internal') return super.fetch(req)
    if (url.pathname === '/put') { await this.store.put('thread', await req.json()); return new Response() }
    return Response.json((await this.store.get('thread')) ?? null)
  }
}`
// `/burst` sends the same call six times from inside one worker, so they truly overlap.
const PROXY = `export default { async fetch(req, env) {
  if (!req.url.endsWith('/burst')) return env.WHATSAPP.fetch(req)
  const body = await req.text()
  const call = async () => {
    const r = await env.WHATSAPP.fetch('https://wa.internal/v1/apply', { method: 'POST', body })
    return r.json()
  }
  return Response.json(await Promise.all(Array.from({ length: 6 }, call)))
} }`

type Reply = { status: number; body: any }
type Port = { fetch(url: string, init?: RequestInit): Promise<Response> }
type Rooms = { idFromName(name: string): { toString(): string }; get(id: unknown): Port }

async function world(t: TestContext, over: Partial<typeof settings> = {}, portal = PROXY) {
  const script = await bundle({ stdin: { contents: SEEDED, resolveDir: resolve('.'), loader: 'ts' } })
  const sent: unknown[] = []
  const mf = new Miniflare({
    workers: [
      {
        name: 'wa',
        script,
        modules: true,
        compatibilityDate: '2025-12-01',
        durableObjects: { CHATS: { className: 'Seeded', useSQLite: true } },
        bindings: { ...settings, ...over },
        outboundService: async (req: { json(): Promise<unknown> }) => {
          sent.push(await req.json())
          return Response.json({ messages: [{ id: 'wamid.' + sent.length }] })
        },
      },
      {
        name: 'portal',
        script: portal,
        modules: true,
        compatibilityDate: '2025-12-01',
        serviceBindings: { WHATSAPP: { name: 'wa', entrypoint: 'partnerRequests' } },
      },
    ],
  })
  t.after(() => mf.dispose())
  const rooms = (await mf.getDurableObjectNamespace('CHATS', 'wa')) as unknown as Rooms
  const roomId = (number: string) => rooms.idFromName('11/22/' + number).toString()
  const room = (number: string) => rooms.get(rooms.idFromName('11/22/' + number))
  const put = async (number: string, thread: unknown) => {
    await room(number).fetch('https://test.internal/put', {
      method: 'POST',
      body: JSON.stringify(thread),
    })
  }
  const read = async (number: string) =>
    (await (await room(number).fetch('https://test.internal/get')).json()) as any
  const edit = async (number: string, change: (thread: any) => void) => {
    const thread = await read(number)
    change(thread)
    await put(number, thread)
  }
  const gate = (await mf.getWorker('portal')) as unknown as Port
  const call = async (route: string, body: unknown, method = 'POST'): Promise<Reply> => {
    const r = await gate.fetch('https://wa.internal/v1/' + route, {
      method,
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    })
    const text = await r.text()
    return { status: r.status, body: text ? JSON.parse(text) : null }
  }
  return { mf, gate, sent, put, read, edit, call, roomId }
}
type World = Awaited<ReturnType<typeof world>>

const ticket = { [A]: hex('a'), [B]: hex('b'), [OUTSIDE]: hex('e') } as Record<string, string>
const shop = { [A]: 'ورشة أ', [B]: 'ورشة ب', [OUTSIDE]: 'ورشة ج' } as Record<string, string>

/** One customer request with both partners invited. Returns the request's deadline. */
async function seed(w: World, language = 'ar', partners = [A, B]) {
  const now = Date.now()
  const expires = now + 5 * hour
  const base = () => ({
    pending: [],
    seen: [],
    history: [],
    expires: now + 24 * hour,
    lastInbound: Math.floor(now / 1000),
  })
  for (const number of partners)
    await w.put(number, {
      ...base(),
      profile: {
        session: '',
        until: 0,
        number,
        active: {
          name: shop[number],
          city: 'الرياض',
          service: 'فني تكييف',
          key: hex('c'),
          expires,
        },
        invitations: [{ id: ticket[number], at: now - 60000, owner: w.roomId(CUSTOMER) }],
      },
    })
  await w.put(CUSTOMER, {
    ...base(),
    history: [{ role: 'user', content: 'ميزانيتي ٩٠٠ وحي الياسمين' }],
    collection: {
      summary: 'صيانة مكيف في الرياض',
      language,
      token: hex('d'),
      expires,
      contacts: ['966522222222'],
      offers: [],
      invites: partners.map((number) => ({
        id: ticket[number],
        provider: w.roomId(number),
        key: hex('c'),
        name: shop[number],
        state: 'accepted',
      })),
    },
  })
  return expires
}

const partner = (whatsapp: string) => ({ businessId: 'biz_' + whatsapp.slice(-4), whatsapp })
const list = async (w: World, number: string) => {
  const r = await w.call('list', { partner: partner(number) })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return waList.parse(r.body).requests
}
const only = async (w: World, number: string) => {
  const requests = await list(w, number)
  assert.equal(requests.length, 1)
  return requests[0]
}
const slot = { ar: '5 يناير 2027 الساعة 17:00', en: '5 January 2027 at 17:00' }
const offer = (
  number: string,
  id: string,
  key: string,
  expires: number,
  over: Record<string, unknown> = {},
  command = 'send_offer',
) => ({
  partner: partner(number),
  id,
  key,
  command,
  consent: true,
  offer: { kind: 'total', price: 150, currency: 'SAR', slot, validUntil: expires + 1000, ...over },
})
const applied = async (w: World, body: unknown) => {
  const r = await w.call('apply', body)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return waApplied.parse(r.body)
}
const refused = async (w: World, body: unknown, status: number, error: string) => {
  const r = await w.call('apply', body)
  assert.deepEqual([r.status, r.body], [status, { error }])
}
const offers = async (w: World) => (await w.read(CUSTOMER)).collection.offers as any[]

test('TA-13 lists only the partner’s own invitation, with no customer or rival data', async (t) => {
  const w = await world(t)
  const expires = await seed(w)
  await w.edit(CUSTOMER, (s) =>
    s.collection.offers.push({
      nonce: ticket[B],
      name: shop[B],
      price: 90,
      currency: 'SAR',
      kind: 'total',
      slot: 'بكرة',
      contact: B,
      submittedAt: Date.now(),
    }),
  )
  const a = await only(w, A)
  assert.equal(a.code, ticket[A].slice(0, 8))
  assert.equal(a.expiresAt, expires)
  assert.equal(a.summary, 'صيانة مكيف في الرياض')
  assert.deepEqual([a.offer, a.stage, a.closed, a.discountRequested], [null, null, false, false])
  const shown = JSON.stringify(a)
  for (const secret of [CUSTOMER, '966522222222', '٩٠٠', 'الياسمين', shop[B], B, w.roomId(CUSTOMER)])
    assert.ok(!shown.includes(secret), secret)
  // Opaque and stable: not the ticket, its code, the room or the number.
  assert.equal((await only(w, A)).id, a.id)
  for (const part of [ticket[A], a.code, w.roomId(A), A]) assert.ok(!a.id.includes(part), part)
  const one = await w.call('get', { partner: partner(A), id: a.id })
  assert.deepEqual(waOne.parse(one.body).request, a)
})

test('TA-13 another partner’s id, a forged index entry and a wrong number reach nothing', async (t) => {
  const w = await world(t)
  const expires = await seed(w)
  const b = await only(w, B)
  for (const route of ['get', 'apply']) {
    const r = await w.call(
      route,
      route === 'get' ? { partner: partner(A), id: b.id } : offer(A, b.id, 'k1', expires),
    )
    assert.deepEqual([r.status, r.body], [404, { error: 'not_found' }])
  }
  // A's index claims B's ticket: the customer record names B as the invited provider.
  await w.edit(A, (s) => (s.profile.invitations[0].id = ticket[B]))
  assert.deepEqual(await list(w, A), [])
  await refused(w, offer(A, b.id, 'k1', expires), 410, 'expired')
  assert.deepEqual(await offers(w), [])
  assert.deepEqual(await list(w, '966500000077'), [])
  await w.edit(B, (s) => (s.profile.number = '966500000077'))
  assert.deepEqual(await list(w, B), [])
  for (const whatsapp of ['', '+' + A, A + '/draft-trial', '../' + A])
    assert.equal((await w.call('list', { partner: partner(whatsapp) })).status, 422, whatsapp)
  for (const body of [
    { partner: partner(A), extra: 1 },
    { partner: { whatsapp: A } },
    'not json',
    'x'.repeat(20000),
  ])
    assert.deepEqual((await w.call('list', body)).body, { error: 'invalid' })
  assert.equal((await w.call('apply', { ...offer(B, b.id, 'k1', expires), consent: false })).status, 422)
  assert.equal((await w.call('list', null, 'GET')).status, 404)
  assert.equal((await w.call('other', {})).status, 404)
})

test('TA-13 public routes and a switched-off network never reach the entrypoint', async (t) => {
  const w = await world(t)
  await seed(w)
  for (const url of [
    'https://pilot.example/v1/list',
    'https://wa.internal/v1/list',
    'https://pilot.example/portal/invitations',
    'https://chat.internal/portal/invitations',
  ]) {
    const r = await w.mf.dispatchFetch(url, {
      method: 'POST',
      body: JSON.stringify({ partner: partner(A), number: A }),
    })
    assert.equal(r.status, 404, url)
  }
  const off = await world(t, { PARTNER_NETWORK: 'off' })
  await seed(off)
  const r = await off.call('list', { partner: partner(A) })
  // Not a refusal: the portal must not read it as "no requests".
  assert.deepEqual([r.status, r.body], [503, null])
})

test('TA-13 expired, unqualified and already decided requests refuse without writing', async (t) => {
  const w = await world(t)
  let expires = await seed(w)
  const { id } = await only(w, A)
  await refused(w, offer(A, id, 'k1', expires, { validUntil: expires - 1 }), 422, 'validity_too_short')
  await refused(w, offer(A, id, 'k1', expires, { price: 0.001 }), 422, 'invalid')
  await refused(
    w,
    offer(A, id, 'k1', expires, { slot: { ar: 'ب'.repeat(61), en: 'x' } }),
    422,
    'invalid',
  )

  await w.edit(CUSTOMER, (s) => (s.collection.expires = Date.now() - 1))
  assert.deepEqual(await list(w, A), [])
  assert.equal((await w.call('get', { partner: partner(A), id })).status, 404)
  await refused(w, offer(A, id, 'k1', expires), 410, 'expired')
  await w.edit(CUSTOMER, (s) => delete s.collection)
  await refused(w, offer(A, id, 'k1', expires), 410, 'expired')

  expires = await seed(w)
  await w.edit(A, (s) => (s.profile.active.expires = Date.now() - 1))
  await refused(w, offer(A, id, 'k1', expires), 410, 'expired')
  await seed(w)
  await w.edit(A, (s) => (s.profile.active.key = hex('f')))
  await refused(w, offer(A, id, 'k1', expires), 410, 'expired')

  expires = await seed(w)
  await w.edit(A, (s) => (s.lastInbound = Math.floor(Date.now() / 1000) - 25 * 3600))
  await refused(w, offer(A, id, 'k1', expires), 403, 'forbidden')
  assert.deepEqual(await offers(w), [])

  expires = await seed(w)
  await w.edit(CUSTOMER, (s) => {
    s.collection.appointment = { stage: 'confirmed', ticket: ticket[B], code: 'abc12345' }
  })
  const lost = await only(w, A)
  assert.deepEqual([lost.stage, lost.closed], [null, true])
  await refused(w, offer(A, id, 'k1', expires), 409, 'conflict')
  const won = await only(w, B)
  assert.deepEqual([won.stage, won.closed], ['confirmed', false])
  assert.deepEqual(await offers(w), [])
})

test('TA-13 a partner outside the pilot audience cannot write', async (t) => {
  const w = await world(t)
  const expires = await seed(w, 'ar', [A, OUTSIDE])
  const { id } = await only(w, OUTSIDE)
  await refused(w, offer(OUTSIDE, id, 'k1', expires), 403, 'forbidden')
  assert.deepEqual(await offers(w), [])
})

test('TA-13 one write per key: resends replay, changed content conflicts', async (t) => {
  const w = await world(t)
  const expires = await seed(w)
  const { id } = await only(w, A)
  const body = offer(A, id, 'k1', expires)
  const first = await applied(w, body)
  assert.equal(first.outcome, 'applied')
  assert.deepEqual(
    { ...first.request.offer, sentAt: 0 },
    {
      key: 'k1',
      kind: 'total',
      price: 150,
      currency: 'SAR',
      slot: slot.ar,
      sentAt: 0,
      withdrawn: false,
    },
  )
  // The reply was lost: the same key comes back.
  const again = await applied(w, body)
  assert.equal(again.outcome, 'replayed')
  assert.deepEqual(again.request, first.request)
  await refused(w, offer(A, id, 'k1', expires, { price: 140 }), 409, 'conflict')
  await refused(w, offer(A, id, 'k2', expires), 409, 'existing_offer')
  const stored = await offers(w)
  assert.equal(stored.length, 1)
  assert.deepEqual([stored[0].nonce, stored[0].name], [ticket[A], shop[A]])
  // Sharing a number or coordinating an appointment was never consented to.
  assert.ok(!stored[0].contact && !stored[0].coordinate)
  assert.ok((await w.read(CUSTOMER)).collection.notifyAt)
  assert.deepEqual(w.sent, [])
  // A replay still answers after the partner's activation ends, and writes nothing.
  await w.edit(A, (s) => (s.profile.active.expires = Date.now() - 1))
  assert.equal((await applied(w, body)).outcome, 'replayed')
  assert.equal((await offers(w)).length, 1)
})

test('TA-13 simultaneous resends write once', async (t) => {
  const w = await world(t)
  const expires = await seed(w)
  const { id } = await only(w, A)
  const r = await w.gate.fetch('https://wa.internal/burst', {
    method: 'POST',
    body: JSON.stringify(offer(A, id, 'k1', expires)),
  })
  const results = ((await r.json()) as unknown[]).map((x) => waApplied.parse(x))
  assert.equal(results.filter((r) => r.outcome === 'applied').length, 1)
  assert.equal((await offers(w)).length, 1)
})

test('TA-13 revision only after a discount request, in the customer’s language', async (t) => {
  const w = await world(t)
  const expires = await seed(w, 'ur')
  const { id } = await only(w, A)
  const revise = (key: string, price: number) => offer(A, id, key, expires, { price }, 'revise_offer')
  await refused(w, revise('r1', 120), 409, 'conflict')
  assert.equal((await applied(w, offer(A, id, 'k1', expires))).request.offer?.slot, slot.en)
  await refused(w, revise('r1', 120), 409, 'existing_offer')
  await w.edit(CUSTOMER, (s) => (s.collection.invites[0].requested = true))
  assert.equal((await only(w, A)).discountRequested, true)
  await refused(w, revise('r1', 150), 422, 'invalid')
  const second = await applied(w, revise('r2', 120))
  assert.deepEqual(
    [second.request.offer?.price, second.request.offer?.previousPrice, second.request.offer?.key],
    [120, 150, 'r2'],
  )
  assert.equal(second.request.discountRequested, false)
  // A late resend of the first send changes nothing.
  assert.equal((await applied(w, offer(A, id, 'k1', expires))).outcome, 'replayed')
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [120],
  )
})

test('TA-13 an offer made in WhatsApp keeps a null key and keeps its own coordination', async (t) => {
  const w = await world(t)
  const expires = await seed(w)
  const { id } = await only(w, A)
  await w.edit(CUSTOMER, (s) => {
    s.collection.invites[0].requested = true
    s.collection.offers.push({
      nonce: ticket[A],
      name: shop[A],
      price: 200,
      currency: 'SAR',
      kind: 'total',
      slot: 'بكرة',
      contact: A,
      coordinate: true,
      submittedAt: Date.now(),
    })
  })
  assert.equal((await only(w, A)).offer?.key, null)
  await refused(w, offer(A, id, 'k1', expires), 409, 'existing_offer')
  await applied(w, offer(A, id, 'r1', expires, {}, 'revise_offer'))
  const [stored] = await offers(w)
  assert.deepEqual([stored.price, stored.contact, stored.coordinate], [150, A, true])
})

/** The portal's own client, from this tree once merged, else read from its branch commit. */
function portalSources(t: TestContext) {
  if (existsSync('server/partner/binding.ts')) return resolve('.')
  const dir = mkdtempSync(join(tmpdir(), 'ta13-portal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  try {
    const tar = execFileSync(
      'git',
      ['archive', '38f5210', 'server/partner', 'shared/contracts/partner'],
      { maxBuffer: 1 << 25, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
  } catch {
    return
  }
  return dir
}
const PORTAL = `
import { bindingSource } from './server/partner/binding'
export default { async fetch(req, env) {
  const { op, args, lose } = await req.json()
  const source = bindingSource({ async fetch(url, init) {
    const r = await env.WHATSAPP.fetch(url, init)
    if (lose) { await r.text(); throw new Error('reply lost') }
    return r
  } })
  try { return Response.json({ ok: (await source[op](...args)) ?? null }) }
  catch (e) { return Response.json({ code: e.code ?? 'unknown', reason: e.message }) }
} }`

test('TA-13 binding.ts from the portal branch reads and writes through the entrypoint', async (t) => {
  const dir = portalSources(t)
  if (!dir) return t.skip('commit 38f5210 is not in this clone')
  const script = await bundle({
    stdin: { contents: PORTAL, resolveDir: dir, loader: 'ts' },
    nodePaths: [resolve('node_modules')],
  })
  const w = await world(t, {}, script)
  const expires = await seed(w)
  const portal = async (op: string, args: unknown[], lose = false) =>
    (await (
      await w.gate.fetch('https://portal.example/', {
        method: 'POST',
        body: JSON.stringify({ op, args, lose }),
      })
    ).json()) as any
  const [request] = (await portal('list', [partner(A)])).ok
  assert.deepEqual([request.reference, request.state], [ticket[A].slice(0, 8), 'new'])
  assert.equal((await portal('get', [partner(B), request.id])).ok, null)
  const command = (price: number, type = 'send_offer', validUntil = expires + 1000) => ({
    type,
    offer: {
      form: 'quick',
      kind: 'total',
      price,
      currency: 'SAR',
      startsAt: new Date(Date.now() + 24 * hour).toISOString(),
      durationMinutes: null,
      validUntil: new Date(validUntil).toISOString(),
      extras: [],
      terms: '',
      warranty: '',
      note: '',
      attachments: [],
    },
  })
  const short = await portal('apply', [partner(A), request.id, command(150, 'send_offer', 1), 'k0'])
  assert.deepEqual([short.code, short.reason], ['invalid', 'validity_too_short'])
  const send = [partner(A), request.id, command(150), 'k1']
  assert.equal((await portal('apply', send, true)).code, 'unknown')
  assert.equal((await offers(w)).length, 1)
  const resent = (await portal('apply', send)).ok
  assert.deepEqual([resent.state, resent.offers[0].price], ['offered', 150])
  assert.equal((await offers(w)).length, 1)
  const second = await portal('apply', [partner(A), request.id, command(150), 'k2'])
  assert.deepEqual([second.code, second.reason], ['conflict', 'existing_offer'])
  await w.edit(CUSTOMER, (s) => (s.collection.invites[0].requested = true))
  assert.equal((await portal('get', [partner(A), request.id])).ok.state, 'negotiating')
  const revised = await portal('apply', [partner(A), request.id, command(120, 'revise_offer'), 'r1'])
  assert.deepEqual([revised.ok.state, revised.ok.offers[0].price], ['offered', 120])
  await w.edit(CUSTOMER, (s) => delete s.collection)
  const gone = await portal('apply', [partner(A), request.id, command(110, 'revise_offer'), 'r2'])
  assert.equal(gone.code, 'expired')
})

test('TA-13 a number or link typed into the request text never crosses to the portal', async (t) => {
  const w = await world(t)
  await seed(w)
  await w.edit(CUSTOMER, (s) => {
    s.collection.summary =
      'صيانة مكيف، كلمني ٠٥٠ ١٢٣ ٤٥٦٧ أو +966511111111 أو a@b.co أو https://wa.me/966511111111 يوم 5/1'
  })
  const { summary } = await only(w, A)
  assert.equal(summary, 'صيانة مكيف، كلمني … أو … أو … أو … يوم 5/1')
})
