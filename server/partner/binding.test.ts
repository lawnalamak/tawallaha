/** The portal's side of the WhatsApp record, through the binding. All data is made up. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  identityKey,
  IDENTITY_HEADER,
  PartnerError,
  type PartnerRequest,
  type Session,
} from '../../shared/contracts/partner'
import { createPartnerApi } from './api'
import { bindingSource, slotText, type Binding } from './binding'
import { memoryStore } from './memory-store'
import { addOffer } from '../wa/quotes'
import { fakeMailer, keep, ORIGIN } from './testing'
import { asBinding, waStandIn } from './wa-standin.testing'

const HOUR = 3_600_000
const PHONE_A = '966500000001'
const PHONE_B = '966500000002'
const account = {
  name: 'ورشة التجربة',
  city: 'الرياض',
  service: 'تكييف',
  receiving: true,
  consentedAt: '2026-12-01T00:00:00.000Z',
}
const nothing = () =>
  memoryStore({
    businesses: {},
    emails: {},
    sessions: {},
    challenges: {},
    sends: {},
    identities: {},
    proofs: {},
    receipts: {},
    holds: {},
    asked: {},
    sources: {},
  })
const ref = (whatsapp: string) => ({ businessId: 'biz_test', whatsapp })

function setup() {
  const wa = waStandIn()
  const mailer = fakeMailer()
  const api = createPartnerApi({
    store: nothing(),
    requests: bindingSource(asBinding(wa)),
    mailer,
    origins: [ORIGIN],
    secret: 'test-only-secret',
  })
  return { wa, mailer, api }
}
type Server = ReturnType<typeof setup>

function browser({ api }: Server) {
  const self = {
    cookie: '',
    flow: '',
    identity: null as string | null,
    async call(path: string, body?: unknown, key?: string, extra: Record<string, string> = {}) {
      const headers: Record<string, string> = { ...extra }
      const jar = [self.cookie, self.flow].filter(Boolean).join('; ')
      if (jar) headers.Cookie = jar
      if (self.identity) headers[IDENTITY_HEADER] = self.identity
      if (key) headers['Idempotency-Key'] = key
      if (body !== undefined)
        Object.assign(headers, { Origin: ORIGIN, 'Content-Type': 'application/json' })
      const res = await api.handle(
        new Request(`${ORIGIN}/partner/v1${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
      const set = res.headers.get('Set-Cookie')
      if (set) keep(self, set)
      const text = await res.text()
      return { status: res.status, body: text ? JSON.parse(text) : undefined }
    },
    async whoAmI() {
      self.identity = null
      const session = (await self.call('/session')).body as Session | null
      self.identity = identityKey(session)
      return session
    },
  }
  return self
}

async function byPhone(server: Server, phone: string) {
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(phone, undefined, account))!.split(';')[0]
  await tab.whoAmI()
  return tab
}

/** Links an address to the phone account, then signs a fresh browser in with it alone. */
async function byEmail(server: Server, phone: string, email: string) {
  const first = await byPhone(server, phone)
  const linked = await first.call('/auth/email/link', { email })
  const code = () => server.mailer.sent.at(-1)!.code
  await first.call('/auth/email/link/verify', { challengeId: linked.body.challengeId, code: code() })
  const tab = browser(server)
  // The same address within a minute is the same challenge; a different clock is not needed here.
  const started = await tab.call('/auth/email/start', { email })
  const signed = await tab.call('/auth/email/verify', {
    challengeId: started.body.challengeId,
    code: code(),
  })
  assert.equal(signed.body.outcome, 'signed_in')
  await tab.whoAmI()
  return tab
}

const offer = (changes: object = {}) => ({
  type: 'send_offer',
  offer: {
    form: 'quick',
    kind: 'total',
    price: 200,
    currency: 'SAR',
    extras: [],
    startsAt: '2027-01-05T14:00:00.000Z',
    durationMinutes: 60,
    terms: '',
    warranty: '',
    validUntil: new Date(Date.now() + 24 * HOUR).toISOString(),
    note: '',
    attachments: [],
    ...changes,
  },
})
const send = (tab: ReturnType<typeof browser>, id: string, key: string, command = offer()) =>
  tab.call(`/requests/${id}/commands`, command, key)

test('phone and email sign-in each show only the partner’s own requests', async () => {
  const server = setup()
  const mineA = server.wa.invite(PHONE_A, { summary: 'طلب أول' })
  const mineB = server.wa.invite(PHONE_B, { summary: 'طلب ثان' })
  const phone = await byPhone(server, PHONE_A)
  const email = await byEmail(server, PHONE_B, 'b@demo.example')
  for (const [tab, own, other] of [
    [phone, mineA, mineB],
    [email, mineB, mineA],
  ] as const) {
    const list = await tab.call(
      '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0',
    )
    assert.deepEqual(
      list.body.items.map((r: PartnerRequest) => r.id),
      [own],
    )
    assert.equal((await tab.call(`/requests/${other}`)).status, 404)
    assert.equal((await send(tab, other, `k-${other}`)).status, 404)
  }
  assert.equal(server.wa.writes, 0)
})

test('the partner sent to the record is the one in the session, whatever the browser says', async () => {
  const server = setup()
  const theirs = server.wa.invite(PHONE_B)
  const tab = await byPhone(server, PHONE_A)
  server.wa.partners.length = 0
  const headers = { 'X-Partner-Whatsapp': PHONE_B }
  assert.equal(
    (await tab.call(`/requests/${theirs}?whatsapp=${PHONE_B}`, undefined, undefined, headers)).status,
    404,
  )
  const smuggled = { ...offer(), partner: { whatsapp: PHONE_B } }
  assert.equal((await tab.call(`/requests/${theirs}/commands`, smuggled, 'k1')).status, 422)
  assert.deepEqual([...new Set(server.wa.partners)], [PHONE_A])
})

test('only what the record holds is shown, and nothing is made up', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A, { summary: 'تنظيف مكيف، جوالي 0501234567' })
  const tab = await byPhone(server, PHONE_A)
  const view = (await tab.call(`/requests/${id}`)).body as PartnerRequest
  assert.equal(view.state, 'new')
  assert.match(view.reference, /^[a-f0-9]{8}$/)
  assert.deepEqual(
    [view.area, view.category, view.details, view.wantedAt, view.events, view.appointment],
    [{ city: '', district: '' }, '', [], '', [], null],
  )
  assert.deepEqual([view.contact, view.exactLocation, view.rating], [null, null, null])
  assert.ok(!view.need.includes('0501234567') && !view.title.includes('0501234567'), view.need)

  server.wa.whatsappOffer(id, 150, 'غدا العصر')
  const [stored] = ((await tab.call(`/requests/${id}`)).body as PartnerRequest).offers
  assert.deepEqual(
    [stored.slot, stored.startsAt, stored.durationMinutes, stored.price],
    ['غدا العصر', null, null, 150],
  )
})

test('a WhatsApp side that says more than the contract is not passed on', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A)
  const tab = await byPhone(server, PHONE_A)
  server.wa.leak = { customerPhone: '966511111111' }
  const res = await tab.call(`/requests/${id}`)
  assert.deepEqual([res.status, res.body], [503, { error: 'unavailable' }])
})

test('an offer reaches the record once, and is reported only as what it stored', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A)
  const tab = await byPhone(server, PHONE_A)
  const sent = await send(tab, id, 'k1')
  assert.equal(sent.status, 200)
  assert.equal(sent.body.state, 'offered')
  const [stored] = sent.body.offers
  assert.deepEqual(
    [stored.price, stored.slot, stored.startsAt],
    [200, '5 يناير 2027 الساعة 17:00', null],
  )
  assert.equal(server.wa.writes, 1)
})

test('a lost answer is resent under the same key and written once', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A)
  const tab = await byPhone(server, PHONE_A)
  const command = offer()
  server.wa.loseReply = true
  const lost = await send(tab, id, 'k1', command)
  assert.deepEqual([lost.status, lost.body], [503, { error: 'unavailable' }])
  server.wa.loseReply = false
  const again = await send(tab, id, 'k1', command)
  assert.equal(again.status, 200)
  assert.deepEqual([server.wa.writes, server.wa.applyCalls, server.wa.offersOf(id).length], [1, 2, 1])
})

test('an earlier offer is never reported as this one being sent', async () => {
  const server = setup()
  const tab = await byPhone(server, PHONE_A)

  // Already there when the screen is read.
  const seen = server.wa.invite(PHONE_A)
  server.wa.whatsappOffer(seen)
  assert.equal((await send(tab, seen, 'k1')).status, 409)

  // Arrives from WhatsApp between the read and the write: bidResponse answers 200 without writing.
  for (const naive of [false, true]) {
    const id = server.wa.invite(PHONE_A)
    server.wa.naive = naive
    server.wa.beforeApply = (target) => void server.wa.whatsappOffer(target, 200)
    const res = await send(tab, id, `race-${naive}`)
    assert.deepEqual([res.status, res.body], [409, { error: 'existing_offer' }], `naive ${naive}`)
    server.wa.beforeApply = null
  }
  assert.equal(server.wa.writes, 0)
})

test('what the record cannot hold is refused before anything is sent', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A)
  const tab = await byPhone(server, PHONE_A)
  const extras = [{ label: 'قطع', amount: 20 }]
  for (const [n, changes] of [
    { note: 'ملاحظة' },
    { terms: 'دفع عند الإنجاز' },
    { warranty: 'شهر' },
    { extras },
  ].entries()) {
    const res = await send(tab, id, `k${n}`, offer(changes))
    assert.deepEqual([res.status, res.body], [422, { error: 'price_time_only' }])
  }
  assert.equal(server.wa.applyCalls, 0)
})

test('a lower price after a discount request is written as a revision', async () => {
  const server = setup()
  const id = server.wa.invite(PHONE_A)
  const tab = await byPhone(server, PHONE_A)
  await send(tab, id, 'k1')
  server.wa.askDiscount(id)
  const asked = (await tab.call(`/requests/${id}`)).body as PartnerRequest
  assert.deepEqual([asked.state, asked.discountRequest?.at], ['negotiating', null])
  const res = await send(tab, id, 'k2', { ...offer({ price: 180 }), type: 'revise_offer' })
  assert.equal(res.status, 200)
  assert.deepEqual([res.body.offers[0].price, res.body.offers[0].revision], [180, 2])
})

test('the stage the record reports becomes the request state, without telling who else won', async () => {
  const server = setup()
  const tab = await byPhone(server, PHONE_A)
  const expected = {
    review: 'offered',
    waiting: 'awaiting_approval',
    confirmed: 'scheduled',
    working: 'in_progress',
    reported: 'awaiting_customer',
    complete: 'completed',
    disputed: 'disputed',
  } as const
  for (const [stage, state] of Object.entries(expected)) {
    const id = server.wa.invite(PHONE_A)
    server.wa.whatsappOffer(id)
    server.wa.choose(id, stage as keyof typeof expected)
    assert.equal((await tab.call(`/requests/${id}`)).body.state, state, stage)
  }
  const lost = server.wa.invite(PHONE_A)
  server.wa.whatsappOffer(lost)
  server.wa.choose(lost, 'waiting', false)
  const view = (await tab.call(`/requests/${lost}`)).body as PartnerRequest
  assert.deepEqual([view.state, view.offers[0].state], ['closed', 'not_selected'])

  // The record keeps no history, so no rate or total is worked out from what is left in it.
  const dashboard = await tab.call('/dashboard')
  assert.equal(dashboard.status, 200)
  assert.deepEqual(
    [dashboard.body.responseRate, dashboard.body.winRate, dashboard.body.confirmedValue],
    [null, null, []],
  )
  assert.deepEqual(dashboard.body.upcoming, [])
})

test('a failing or misconfigured binding is an error, never an empty list or a refusal', async () => {
  const answer = (status: number, body: string): Binding => ({
    fetch: async () => new Response(body, { status }),
  })
  const broken: [string, Binding | undefined][] = [
    ['no binding', undefined],
    ['throws', { fetch: async () => Promise.reject(Error('gone')) }],
    ['server error', answer(500, 'x')],
    ['wrong route', answer(404, 'Not found')],
    ['not JSON', answer(200, '<html>')],
    // A server fault that names a refusal is still a fault: the write may have happened.
    ['fault naming a refusal', answer(500, '{"error":"conflict"}')],
    ['unknown refusal', answer(409, '{"error":"other"}')],
    ['wrong shape', answer(200, '{}')],
    ['silent', { fetch: () => new Promise<Response>(() => {}) }],
  ]
  for (const [name, binding] of broken) {
    const source = bindingSource(binding, { timeoutMs: 50 })
    for (const call of [() => source.list(ref(PHONE_A)), () => source.get(ref(PHONE_A), 'rq_x')])
      await assert.rejects(call, (e) => !(e instanceof PartnerError), name)
  }
})

test('the slot text passes the WhatsApp record’s own check, in both languages', () => {
  for (let month = 0; month < 12; month++) {
    const at = new Date(Date.UTC(2027, month, 28, 20, 45)).toISOString()
    for (const slot of Object.values(slotText(at))) {
      const room = { offers: [], expires: Date.now() + HOUR } as never
      const form = new URLSearchParams({
        nonce: 'a'.repeat(32),
        name: 'ورشة التجربة',
        slot,
        kind: 'total',
        currency: 'SAR',
        price: '10',
        agree: 'yes',
      })
      assert.equal(addOffer(room, form, Date.now()), 201, slot)
    }
  }
})
