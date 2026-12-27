/**
 * TA-13: requests linked to a partner by its registry id, with no WhatsApp number anywhere. The
 * switchboard here is a stand-in (switchboard-standin.testing.ts); none exists.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspace, type PartnerRequest } from '../../shared/contracts/partner'
import { switchboardSource } from './switchboard'
import { switchboardStandIn } from './switchboard-standin.testing'
import { browser, fakeServer, ORIGIN, PHONE_A, type FakeServer } from './testing'

const HOUR = 3_600_000
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'
const A = 'a@demo.example'
const B = 'b@demo.example'

type Tab = ReturnType<typeof browser>

function setup({ connected = true } = {}) {
  const board = switchboardStandIn()
  const server = fakeServer(
    ORIGIN,
    connected ? { switchboard: switchboardSource(board, { timeoutMs: 500 }) } : {},
  )
  return { board, server }
}

/** Registers by email alone and returns the signed-in browser and its registry id. */
async function emailPartner(server: FakeServer, email = A) {
  const tab = browser(server)
  const started = await tab.post('/auth/email/start', { email })
  const code = server.mailer.sent.filter((m) => m.to === email).at(-1)!.code
  const { challengeId } = started.body
  await tab.post('/auth/email/verify', { challengeId, code })
  const made = await tab.post(
    '/auth/email/register',
    {
      type: 'company',
      name: 'ورشة البريد',
      city: 'الرياض',
      service: 'تكييف',
      consent: true,
      challengeId,
    },
    { key: 'register-' + email },
  )
  assert.equal(made.status, 200, JSON.stringify(made.body))
  await tab.whoAmI()
  return { tab, partnerId: server.partners.partners.get(email)!.id }
}

const offer = (price = 200, type = 'send_offer', more: object = {}) => ({
  type,
  offer: {
    form: 'quick',
    kind: 'total',
    price,
    currency: 'SAR',
    extras: [],
    startsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
    durationMinutes: 60,
    terms: '',
    warranty: '',
    validUntil: new Date(Date.now() + 24 * HOUR).toISOString(),
    note: '',
    attachments: [],
    ...more,
  },
})
const withdraw = (reason = 'تعارض في المواعيد') => ({ type: 'withdraw_offer', reason })
const send = (tab: Tab, id: string, command: object, key: string) =>
  tab.post(`/requests/${id}/commands`, command, { key })
const items = async (tab: Tab) => {
  const res = await tab.get(LIST)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body.items as PartnerRequest[]
}
const answer = (r: { status: number; body: { error?: string } }) => [r.status, r.body?.error]

test('with no switchboard nothing changes: nothing is listed, opened or asked', async () => {
  const { board, server } = setup({ connected: false })
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)

  assert.deepEqual(await items(tab), [])
  assert.equal((await tab.get(`/requests/${id}`)).status, 404)
  assert.equal((await send(tab, id, offer(), 'k1')).status, 404)
  assert.equal((await send(tab, id, withdraw(), 'k2')).status, 422)
  assert.equal((await tab.get('/workspace')).body.directRequests, undefined)
  assert.deepEqual(board.asked, [])
})

test('an email-only partner gets the requests linked to its registry id, and no number', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId, 'صيانة مكيف، اتصل على 0551234567')

  const [view] = await items(tab)
  assert.deepEqual([view.id, view.state, view.contact, view.exactLocation], [id, 'new', null, null])
  assert.ok(!view.need.includes('0551234567'), view.need)
  assert.deepEqual((await tab.get(`/requests/${id}`)).body, view)
  assert.equal((await tab.get('/dashboard')).body.counts.new, 1)

  // Only the id crosses: no number, address or portal account.
  for (const body of board.asked) assert.deepEqual(JSON.parse(body).partner, { partnerId }, body)

  const shown = workspace.parse((await tab.get('/workspace')).body)
  assert.deepEqual([shown.directRequests, shown.business.contacts.whatsapp], [true, ''])
})

test('one offer is written for a key: repeated, pressed twice, or resent after a lost answer', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const command = offer()

  board.loseReply = true
  assert.deepEqual(answer(await send(tab, id, command, 'k1')), [503, 'switchboard_unavailable'])
  board.loseReply = false
  const resent = await send(tab, id, command, 'k1')
  assert.deepEqual([resent.status, resent.body.state], [200, 'offered'])
  const both = await Promise.all([send(tab, id, command, 'k1'), send(tab, id, command, 'k1')])
  for (const r of both) assert.equal(r.status, 200, JSON.stringify(r.body))

  assert.equal((await send(tab, id, offer(150), 'k2')).status, 409)
  assert.deepEqual(answer(await send(tab, id, offer(150), 'k1')), [409, 'key_reused'])
  assert.equal(board.writes, 1)
  assert.equal(board.offerOf(id)!.price, 200)
})

test('a resend is not told its offer stands once another has replaced it', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const first = offer(200)
  board.loseReply = true
  await send(tab, id, first, 'k1')
  board.loseReply = false
  assert.equal((await send(tab, id, offer(170, 'revise_offer'), 'k2')).status, 200)
  assert.deepEqual(answer(await send(tab, id, first, 'k1')), [409, 'existing_offer'])
  assert.deepEqual([board.offerOf(id)!.price, board.writes], [170, 2])
})

test('what the switchboard would not carry is refused, not dropped', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const res = await send(tab, id, offer(200, 'send_offer', { note: 'اتصل بي' }), 'k1')
  assert.deepEqual(answer(res), [422, 'price_time_only'])
  assert.equal(board.writes, 0)
})

test('a discount is answered by a revision of the one offer', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  await send(tab, id, offer(200), 'k1')
  board.askDiscount(id)
  assert.equal((await items(tab))[0].state, 'negotiating')
  const revised = await send(tab, id, offer(170, 'revise_offer'), 'k2')
  assert.equal(revised.status, 200, JSON.stringify(revised.body))
  assert.deepEqual([board.offerOf(id)!.price, board.offerOf(id)!.previousPrice], [170, 200])
})

test('a cancelled request is shown as cancelled and takes no offer', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  board.cancel(id)
  assert.equal((await items(tab))[0].state, 'cancelled')
  assert.equal((await send(tab, id, offer(), 'k1')).status, 409)
  assert.equal(board.writes, 0)
})

test('a cancellation between the read and the write refuses the offer', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  board.beforeApply = board.cancel
  assert.deepEqual(answer(await send(tab, id, offer(), 'k1')), [409, 'cancelled'])
  assert.equal(board.offerOf(id), null)
  board.beforeApply = null
  // Refused for good: the same key again is not "in progress" and writes nothing.
  assert.equal((await send(tab, id, offer(), 'k1')).status, 409)
  assert.equal(board.writes, 0)
})

test('an offer that landed before a cancellation is reported as it is', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const command = offer()
  board.loseReply = true
  await send(tab, id, command, 'k1')
  board.loseReply = false
  board.cancel(id)
  const resent = await send(tab, id, command, 'k1')
  assert.deepEqual([resent.status, resent.body.state], [200, 'cancelled'])
  assert.equal(resent.body.offers[0].price, 200)
  assert.equal(board.writes, 1)
})

test('a partner withdraws its offer once, and may send another', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  await send(tab, id, offer(200), 'k1')

  const gone = await send(tab, id, withdraw(), 'k2')
  assert.equal(gone.status, 200, JSON.stringify(gone.body))
  assert.deepEqual([gone.body.state, gone.body.offers[0].state], ['open', 'withdrawn'])
  assert.equal((await send(tab, id, withdraw(), 'k2')).status, 200)
  assert.equal((await send(tab, id, withdraw(), 'k3')).status, 409)
  assert.equal(board.writes, 2)
  assert.ok(board.asked.some((body) => body.includes('"reason":"تعارض في المواعيد"')))

  const again = await send(tab, id, offer(180), 'k4')
  assert.deepEqual([again.status, again.body.state], [200, 'offered'])
  assert.equal(board.offerOf(id)!.price, 180)
})

test('a partner never sees or writes another partner’s request', async () => {
  const { board, server } = setup()
  const a = await emailPartner(server, A)
  const b = await emailPartner(server, B)
  assert.notEqual(a.partnerId, b.partnerId)
  const mine = board.link(a.partnerId)

  assert.deepEqual(await items(b.tab), [])
  assert.equal((await b.tab.get(`/requests/${mine}`)).status, 404)
  assert.equal((await send(b.tab, mine, offer(), 'k')).status, 404)
  assert.equal(board.writes, 0)
  assert.equal((await send(a.tab, mine, offer(211), 'k')).status, 200)
  const theirs = board.link(b.partnerId)
  assert.equal((await send(b.tab, theirs, offer(187), 'k')).status, 200)
  assert.deepEqual(
    (await items(a.tab)).map((r) => [r.id, r.offers[0].price]),
    [[mine, 211]],
  )
})

test('an answer that mixes partners up, or says too much, is not shown', async () => {
  const { board, server } = setup()
  const a = await emailPartner(server, A)
  const b = await emailPartner(server, B)
  const theirs = board.link(b.partnerId)

  board.misroute = true
  assert.deepEqual(answer(await a.tab.get(LIST)), [503, 'switchboard_unavailable'])
  assert.deepEqual(answer(await a.tab.get(`/requests/${theirs}`)), [503, 'switchboard_unavailable'])
  assert.equal((await send(a.tab, theirs, offer(), 'k')).status, 503)
  board.misroute = false
  assert.equal(board.writes, 0)

  board.leak = { phone: '966551234567' }
  assert.deepEqual(answer(await b.tab.get(LIST)), [503, 'switchboard_unavailable'])
  board.leak = null
  board.down = true
  assert.deepEqual(answer(await b.tab.get(LIST)), [503, 'switchboard_unavailable'])
})

test('a WhatsApp partner keeps its own path, and linking an email changes nothing', async () => {
  const { board, server } = setup()
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(PHONE_A))!.split(';')[0]
  await tab.whoAmI()
  const before = await items(tab)
  assert.ok(before.length > 0)
  assert.equal((await tab.get('/workspace')).body.directRequests, undefined)
  const refused = await send(tab, before[0].id, withdraw(), 'k')
  assert.notEqual(refused.status, 200)

  const linked = await tab.post('/auth/email/link', { email: 'linked@demo.example' })
  const confirmed = await tab.post('/auth/email/link/verify', {
    challengeId: linked.body.challengeId,
    code: server.mailer.sent.at(-1)!.code,
  })
  assert.equal(confirmed.status, 204)
  const byEmail = browser(server)
  server.clock.ahead += 61_000
  await byEmail.signIn('linked@demo.example')
  assert.equal((await items(byEmail)).length, before.length)
  assert.deepEqual(board.asked, [])
})

test('an account made before ids were kept gets its id at its next sign-in', async () => {
  const { board, server } = setup()
  const { tab, partnerId } = await emailPartner(server)
  board.link(partnerId)
  const [stored] = Object.values(server.store.data().businesses).filter((b) => b.registryId)
  delete stored.registryId
  assert.deepEqual(await items(tab), [])

  const again = browser(server)
  server.clock.ahead += 61_000
  await again.signIn(A)
  assert.equal((await items(again)).length, 1)
})
