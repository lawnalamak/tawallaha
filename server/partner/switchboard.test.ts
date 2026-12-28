/**
 * TA-13: requests linked to a partner by its registry id, with no WhatsApp number anywhere. The
 * switchboard here is a stand-in (switchboard-standin.testing.ts); none exists.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { offerMark, seenOffer, workspace, type PartnerRequest } from '../../shared/contracts/partner'
import { switchboardSource } from './switchboard'
import { switchboardStandIn } from './switchboard-standin.testing'
import { HOST_PASSES } from '../../e2e/partner/host'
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

/*
 * TA-17: two tabs of one account. Each write says which offer its tab was showing; the offer on
 * screen is taken from the portal's own answer, as the browser does.
 */
const OFFERED = 'offer_changed'

async function twoTabs() {
  const { board, server } = setup()
  // Behind the release host, which passes on only the headers it lists.
  const handle = server.api.handle
  server.api.handle = (request) => {
    const headers = new Headers()
    for (const [name, value] of request.headers) if (HOST_PASSES.includes(name)) headers.set(name, value)
    return handle(new Request(request, { headers }))
  }
  const { tab, partnerId } = await emailPartner(server)
  const id = board.link(partnerId)
  const look = async () => offerMark((await tab.get(`/requests/${id}`)).body.offers)
  const write = (command: object, key: string, seen: string) =>
    tab.post(`/requests/${id}/commands`, command, { key, seen })
  const standing = () => {
    const o = board.offerOf(id)
    return o && { price: o.price, withdrawn: o.withdrawn }
  }
  return { board, tab, id, look, write, standing }
}

/** Both tabs read the same offer of 200. */
async function bothSee200() {
  const t = await twoTabs()
  assert.equal((await t.write(offer(200), 'first', await t.look())).status, 200)
  return { ...t, old: await t.look() }
}

test('TA-17: a tab showing a replaced price cannot write over the newer one', async () => {
  const { board, look, write, standing, old } = await bothSee200()
  const down = offer(180, 'revise_offer')
  board.loseReply = true
  assert.equal((await write(down, 'a1', old)).status, 503)
  board.loseReply = false

  assert.deepEqual(answer(await write(offer(190, 'revise_offer'), 'b1', old)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 180, withdrawn: false })
  assert.equal(board.writes, 2)

  // The first tab's resend is its own write, and is answered with it.
  const resent = await write(down, 'a1', old)
  assert.deepEqual([resent.status, resent.body.offers.at(-1).price], [200, 180])
  assert.equal(board.writes, 2)
  // Having looked again, the second tab may write.
  assert.equal((await write(offer(170, 'revise_offer'), 'b2', await look())).status, 200)
  assert.deepEqual(standing(), { price: 170, withdrawn: false })
})

test('TA-17: a change that never arrived is not resent over a newer price', async () => {
  const { board, write, standing, old } = await bothSee200()
  const down = offer(180, 'revise_offer')
  board.down = true
  assert.equal((await write(down, 'a1', old)).status, 503)
  board.down = false
  assert.equal((await write(offer(150, 'revise_offer'), 'b1', old)).status, 200)

  assert.deepEqual(answer(await write(down, 'a1', old)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 150, withdrawn: false })
})

test('TA-17: a withdrawn offer is not brought back by a tab that still shows it', async () => {
  const { board, write, standing, old } = await bothSee200()
  board.loseReply = true
  assert.equal((await write(withdraw(), 'a1', old)).status, 503)
  board.loseReply = false
  const gone = { price: 200, withdrawn: true }

  assert.deepEqual(answer(await write(offer(190, 'revise_offer'), 'b1', old)), [409, OFFERED])
  assert.deepEqual(answer(await write(offer(190), 'b2', old)), [409, OFFERED])
  assert.deepEqual(standing(), gone)

  // The first tab learns its withdrawal landed, without a second write.
  assert.equal((await write(withdraw(), 'a1', old)).status, 200)
  assert.deepEqual(standing(), gone)
  assert.equal(board.writes, 2)
})

test('TA-17: an offer that never arrived is not created after a later one was withdrawn', async () => {
  const { board, look, write, standing } = await twoTabs()
  const nothing = await look()
  const lost = offer(200)
  board.down = true
  assert.equal((await write(lost, 'a1', nothing)).status, 503)
  board.down = false
  assert.equal((await write(offer(300), 'b1', nothing)).status, 200)
  assert.equal((await write(withdraw(), 'b2', await look())).status, 200)

  assert.deepEqual(answer(await write(lost, 'a1', nothing)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 300, withdrawn: true })
})

test('TA-17: an offer that landed and was then withdrawn is not reported as standing', async () => {
  const { board, look, write, standing } = await twoTabs()
  const nothing = await look()
  const first = offer(200)
  board.loseReply = true
  await write(first, 'a1', nothing)
  board.loseReply = false
  assert.equal((await write(withdraw(), 'b1', await look())).status, 200)

  assert.deepEqual(answer(await write(first, 'a1', nothing)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 200, withdrawn: true })
  assert.equal(board.writes, 2)
})

test('TA-17: a tab cannot withdraw a price it has not shown', async () => {
  const { write, standing, old } = await bothSee200()
  assert.equal((await write(offer(150, 'revise_offer'), 'b1', old)).status, 200)
  assert.deepEqual(answer(await write(withdraw(), 'a1', old)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 150, withdrawn: false })
})

test('TA-17: a write that says nothing about the screen is taken as before', async () => {
  const { tab, id, standing } = await bothSee200()
  assert.equal((await send(tab, id, offer(150, 'revise_offer'), 'old-client')).status, 200)
  assert.deepEqual(standing(), { price: 150, withdrawn: false })
})

/*
 * TA-20: the switchboard counts the changes of each partner's offer. The screen is shown that count
 * and names it in a write, and the switchboard writes only if it still stands.
 */
async function counted() {
  const t = await twoTabs()
  /** The request as a screen that asks for the count is given it. */
  const screen = async () => (await t.tab.get(`/requests/${t.id}?revision=1`)).body as PartnerRequest
  const saw = async () => seenOffer(await screen())
  /** The writes that reached the switchboard. */
  const applied = () => t.board.asked.map((body) => JSON.parse(body)).filter((body) => 'command' in body)
  return { ...t, screen, saw, applied }
}

test('TA-20: the count is asked for, and shown only to a screen that asks for it', async () => {
  const { board, tab, id, screen, saw, write } = await counted()
  assert.equal((await screen()).offerRevision, 0)
  const written = await write(offer(200), 'a1', await saw())
  assert.equal(written.status, 200)
  assert.equal((await screen()).offerRevision, 1)

  // A tab from before the count refuses a field it does not know, so none of these carry it.
  assert.ok(!('offerRevision' in written.body))
  assert.ok(!('offerRevision' in (await tab.get(`/requests/${id}`)).body))
  assert.ok(!('offerRevision' in (await items(tab))[0]))
  for (const body of board.asked.map((sent) => JSON.parse(sent)))
    if (!('command' in body)) assert.equal(body.includeOfferRevision, true)
})

test('TA-20: send, revise and withdraw name the count the screen showed', async () => {
  const { write, saw, applied } = await counted()
  assert.equal((await write(offer(200), 'a1', await saw())).status, 200)
  assert.equal((await write(offer(180, 'revise_offer'), 'a2', await saw())).status, 200)
  assert.equal((await write(withdraw(), 'a3', await saw())).status, 200)
  assert.deepEqual(
    applied().map((body) => [body.command, body.expectedOfferRevision]),
    [
      ['send_offer', 0],
      ['revise_offer', 1],
      ['withdraw_offer', 2],
    ],
  )
})

for (const kind of ['send_offer', 'revise_offer', 'withdraw_offer'])
  test(`TA-20: ${kind} does not write over a change made between the read and the write`, async () => {
    const { board, id, write, saw, screen, standing, applied } = await counted()
    if (kind !== 'send_offer') await write(offer(200), 'first', await saw())
    const command = kind === 'withdraw_offer' ? withdraw() : offer(190, kind)
    const before = await saw()
    const writes = board.writes
    board.beforeApply = (request) => {
      board.beforeApply = null
      board.takeElsewhere(request, 150)
    }

    assert.deepEqual(answer(await write(command, 'a1', before)), [409, OFFERED])
    assert.deepEqual(standing(), { price: 150, withdrawn: false })
    // Sent to the switchboard once: nothing retries it on its own.
    assert.equal(applied().filter((body) => body.key === 'a1').length, 1)
    assert.equal(board.writes, writes)

    // The next read shows what stands, and a write made after looking at it lands.
    const now = await screen()
    assert.equal(now.offers.at(-1)!.price, 150)
    const after = kind === 'withdraw_offer' ? withdraw() : offer(190, 'revise_offer')
    assert.equal((await write(after, 'a2', await saw())).status, 200)
    assert.equal(board.offerOf(id)!.withdrawn, kind === 'withdraw_offer')
  })

test('TA-20: a resend names the count it was made under, and is replayed', async () => {
  const { board, write, saw, standing, applied } = await counted()
  await write(offer(200), 'first', await saw())
  const old = await saw()
  const down = offer(180, 'revise_offer')
  board.loseReply = true
  assert.equal((await write(down, 'a1', old)).status, 503)
  board.loseReply = false

  assert.equal((await write(down, 'a1', old)).status, 200)
  assert.deepEqual(standing(), { price: 180, withdrawn: false })
  assert.equal(board.writes, 2)
  assert.deepEqual(
    applied()
      .filter((body) => body.key === 'a1')
      .map((body) => body.expectedOfferRevision),
    [1, 1],
  )
})

test('TA-20: a switchboard from before the count is read and written as before', async () => {
  const { board, tab, write, saw, screen, standing, applied } = await counted()
  board.old = true
  assert.equal((await items(tab)).length, 1)
  assert.ok(!('offerRevision' in (await screen())))
  assert.equal((await write(offer(200), 'a1', await saw())).status, 200)
  assert.equal((await write(offer(180, 'revise_offer'), 'a2', await saw())).status, 200)
  assert.equal((await write(withdraw(), 'a3', await saw())).status, 200)
  assert.deepEqual(standing(), { price: 180, withdrawn: true })
  for (const body of applied()) {
    assert.ok(!('includeOfferRevision' in body), JSON.stringify(body))
    assert.ok(!('expectedOfferRevision' in body), JSON.stringify(body))
  }
})

test('TA-20: a tab from before the count writes as it did; a broken count writes nothing', async () => {
  const { tab, id, look, write, applied } = await counted()
  assert.equal((await write(offer(200), 'a1', await look())).status, 200)
  assert.equal((await send(tab, id, offer(180, 'revise_offer'), 'a2')).status, 200)
  for (const body of applied()) assert.ok(!('expectedOfferRevision' in body), JSON.stringify(body))

  const broken = `${await look()}.x`
  assert.deepEqual(answer(await write(offer(170, 'revise_offer'), 'a3', broken)), [409, OFFERED])
  assert.equal(applied().length, 2)
})

/*
 * TA-21: a switchboard that stops giving the count, such as after being rolled back, lifts no
 * condition. Nothing is written until the count the sender saw can be checked again.
 */
const UNVERIFIED = 'offer_unverified'

for (const kind of ['send_offer', 'revise_offer', 'withdraw_offer'])
  test(`TA-21: ${kind} under a count that is gone writes nothing, and writes once it is back`, async () => {
    const { board, write, saw, screen, applied } = await counted()
    if (kind !== 'send_offer') await write(offer(200), 'first', await saw())
    const command = kind === 'withdraw_offer' ? withdraw() : offer(190, kind)
    const old = await saw()
    const writes = board.writes
    board.old = true

    assert.deepEqual(answer(await write(command, 'a1', old)), [409, UNVERIFIED])
    assert.ok(!('offerRevision' in (await screen())))
    assert.equal(board.writes, writes)
    // Not even tried: the switchboard is not handed a write whose condition it cannot check.
    assert.equal(applied().filter((body) => body.key === 'a1').length, 0)

    board.old = false
    assert.equal(board.writes, writes, 'nothing is written by itself once the count is back')
    assert.equal((await write(command, 'a1', old)).status, 200)
    assert.equal(board.writes, writes + 1)
  })

test('TA-21: after the count is back, a change made meanwhile is reviewed first', async () => {
  const { board, id, write, saw, standing } = await counted()
  await write(offer(200), 'first', await saw())
  const old = await saw()
  board.old = true
  assert.deepEqual(answer(await write(offer(180, 'revise_offer'), 'a1', old)), [409, UNVERIFIED])
  board.takeElsewhere(id, 150)
  assert.deepEqual(answer(await write(offer(180, 'revise_offer'), 'a1', old)), [409, OFFERED])
  board.old = false
  assert.deepEqual(answer(await write(offer(180, 'revise_offer'), 'a1', old)), [409, OFFERED])
  assert.deepEqual(standing(), { price: 150, withdrawn: false })
})

test('TA-21: the count lost between the read and the write is said as that, and writes nothing', async () => {
  const { board, write, saw, standing } = await counted()
  await write(offer(200), 'first', await saw())
  const old = await saw()
  board.beforeApply = () => {
    board.beforeApply = null
    board.old = true
  }
  assert.deepEqual(answer(await write(offer(180, 'revise_offer'), 'a1', old)), [409, UNVERIFIED])
  assert.deepEqual(standing(), { price: 200, withdrawn: false })
  assert.equal(board.writes, 1)
})

test('TA-21: a refusal that is not about the count stays what it was', async () => {
  const { board, write, saw, standing } = await counted()
  await write(offer(200), 'first', await saw())
  const old = await saw()
  // Refuses the write while still giving the count.
  board.beforeApply = () => {
    board.beforeApply = null
    board.refuseNext = 'invalid'
  }
  assert.deepEqual(answer(await write(offer(180, 'revise_offer'), 'a1', old)), [422, 'invalid'])
  assert.deepEqual(standing(), { price: 200, withdrawn: false })
})

test('TA-21: a record that never gave a count is written as before, rolled back or not', async () => {
  const { board, write, saw, standing, applied } = await counted()
  board.old = true
  assert.equal((await write(offer(200), 'a1', await saw())).status, 200)
  const bare = await saw()
  // The count arriving afterwards does not refuse a screen that never saw one.
  board.old = false
  assert.equal((await write(offer(180, 'revise_offer'), 'a2', bare)).status, 200)
  assert.deepEqual(standing(), { price: 180, withdrawn: false })
  assert.ok(!('expectedOfferRevision' in applied().at(-1)))
})
