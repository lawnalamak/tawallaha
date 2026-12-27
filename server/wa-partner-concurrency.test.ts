// TA-14: a portal offer racing the customer, a cancellation, a rival offer and its own retry.
// Each race is forced by holding the model, Graph or a room call half-way through.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { waApplied } from '../shared/contracts/partner/whatsapp'
import {
  A,
  B,
  CUSTOMER,
  PROXY,
  hex,
  world,
  ticket,
  shop,
  seed,
  sleep,
  until,
  list,
  only,
  offer,
  applied,
  offers,
  type World,
} from './wa-partner-harness'

const CUSTOMER2 = '966533333333'
const cancels = ['إلغاء الطلب', 'أوقف التنبيهات']
const declined = 'اعتذر ورشة ب عن الموعد. لم نعتمد بديلًا دون إذنك.'
const live = (t: TestContext, over = {}) =>
  world(t, { PILOT_SENDERS: [A, B, CUSTOMER, CUSTOMER2].join(), ...over }, PROXY)

/** Messages to the customer that show this price: the offer's notification. */
const showing = (w: World, price = 150, to = CUSTOMER) =>
  w.texts(to).filter((x) => x.includes(price + ' SAR'))
const request = async (w: World, number = CUSTOMER) => (await w.read(number)).collection
const gone = (w: World) => until(async () => !(await request(w)), 'cancellation processed')
const burst = async (w: World, bodies: unknown[]) =>
  (await (
    await w.gate.fetch('https://wa.internal/burst', { method: 'POST', body: JSON.stringify(bodies) })
  ).json()) as any[]
const web = (w: World, id: string, price: number) =>
  w.mf.dispatchFetch('https://pilot.example/bid/' + w.roomId(CUSTOMER) + '/' + id, {
    method: 'POST',
    headers: { origin: 'https://pilot.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      kind: 'total',
      currency: 'SAR',
      price: String(price),
      slot: 'بكرة الساعة 5',
      agree: 'yes',
    }).toString(),
  })

/** A request with one invited partner and the portal id and deadline to write to it. */
async function open(w: World, partners = [A, B]) {
  const expires = await seed(w, 'ar', partners)
  return { expires, id: (await only(w, A)).id }
}

// ---- the customer's own message ----

test('TA-14 an offer saved while the model is answering survives and is announced once', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const model = w.hold('api.openai.com')
  await w.say(CUSTOMER, 'كم تتوقع تاخذ الصيانة عادة')
  await model.reached
  await applied(w, offer(A, id, 'k1', expires))
  model.release()
  await until(async () => showing(w).length > 0, 'notification')
  await w.settle(CUSTOMER)
  assert.equal((await offers(w)).length, 1)
  assert.equal(showing(w).length, 1)
  assert.equal(w.texts(CUSTOMER).length, 2, 'the reply and one notification')
})

test('TA-14 an offer saved while a reply is being sent survives and is announced once', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const graph = w.hold('graph.facebook.com')
  await w.say(CUSTOMER, 'عروضي')
  await graph.reached
  await applied(w, offer(A, id, 'k1', expires))
  graph.release()
  await until(async () => showing(w).length > 0, 'notification')
  await w.settle(CUSTOMER)
  assert.equal((await offers(w)).length, 1)
  assert.equal(showing(w).length, 1)
})

// ---- cancellation ----

for (const words of cancels) {
  test('TA-14 «' + words + '» between the portal’s check and write refuses the offer', async (t) => {
    const w = await live(t)
    const { id, expires } = await open(w)
    const check = await w.holdRoom(A, '/available')
    const pending = w.call('apply', offer(A, id, 'k1', expires))
    await check.reached()
    await w.say(CUSTOMER, words)
    await gone(w)
    await check.release()
    const r = await pending
    assert.deepEqual([r.status, r.body], [410, { error: 'expired' }])
    await w.settle(CUSTOMER)
    assert.equal(await request(w), undefined)
    assert.equal(showing(w).length, 0)
    assert.deepEqual(await list(w, A), [])
  })

  test(
    'TA-14 «' + words + '» before the notification: no notification, no return on retry',
    async (t) => {
      const w = await live(t)
      const { id, expires } = await open(w)
      await applied(w, offer(A, id, 'k1', expires))
      await w.say(CUSTOMER, words)
      await gone(w)
      await sleep(2000) // past the moment the notification was due
      const r = await w.call('apply', offer(A, id, 'k1', expires))
      assert.deepEqual([r.status, r.body], [410, { error: 'expired' }])
      await w.settle(CUSTOMER)
      assert.equal(await request(w), undefined)
      assert.equal(showing(w).length, 0)
      assert.deepEqual(await list(w, A), [])
    },
  )

  test('TA-14 «' + words + '» while the notification is in flight does not bring it back', async (t) => {
    const w = await live(t)
    const { id, expires } = await open(w)
    const graph = w.hold('graph.facebook.com')
    await applied(w, offer(A, id, 'k1', expires))
    await graph.reached
    await w.say(CUSTOMER, words)
    graph.release()
    await gone(w)
    await w.settle(CUSTOMER)
    assert.equal(await request(w), undefined)
    assert.equal(showing(w).length, 1, 'the one already on the wire')
  })

  test('TA-14 «' + words + '» while the model is answering stays cancelled', async (t) => {
    const w = await live(t)
    const { id, expires } = await open(w)
    const model = w.hold('api.openai.com')
    await w.say(CUSTOMER, 'كم تتوقع تاخذ الصيانة عادة')
    await model.reached
    await applied(w, offer(A, id, 'k1', expires))
    await w.say(CUSTOMER, words)
    model.release()
    await gone(w)
    await w.settle(CUSTOMER)
    assert.equal(await request(w), undefined)
    assert.equal(showing(w).length, 0)
  })
}

// ---- another offer ----

test('TA-14 portal wins against the same partner’s web form: one offer, one notification', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const check = await w.holdRoom(A, '/available')
  const form = web(w, ticket[A], 120)
  await check.reached()
  await applied(w, offer(A, id, 'k1', expires))
  await check.release()
  assert.equal((await form).status, 200, 'the form keeps the earlier offer')
  await w.settle(CUSTOMER)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [150],
  )
  assert.equal(showing(w).length, 1)
})

test('TA-14 the web form wins against the portal: the portal is told an offer exists', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const check = await w.holdRoom(A, '/available')
  const pending = w.call('apply', offer(A, id, 'k1', expires))
  await check.reached()
  assert.equal((await web(w, ticket[A], 120)).status, 201)
  await check.release()
  const r = await pending
  assert.deepEqual([r.status, r.body], [409, { error: 'existing_offer' }])
  await w.settle(CUSTOMER)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [120],
  )
  assert.equal(showing(w, 120).length, 1)
})

test('TA-14 a partner who quoted through the shared link cannot add a second offer', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const token = (await request(w)).token
  await w.say(A, 'عرض تولاها ' + w.roomId(CUSTOMER) + '/' + token)
  await w.settle(A)
  await w.say(A, 'عرض ' + token.slice(0, 8) + ' | ورشة أ | ١٢٠ ريال | بعد ساعة')
  await w.settle(A)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [120],
  )
  const r = await w.call('apply', offer(A, id, 'k1', expires))
  assert.deepEqual([r.status, r.body], [409, { error: 'existing_offer' }])
  assert.equal((await web(w, ticket[A], 110)).status, 200)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [120],
  )
})

test('TA-14 a shared-link quote landing between check and write still counts', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const check = await w.holdRoom(A, '/available')
  const pending = w.call('apply', offer(A, id, 'k1', expires))
  await check.reached()
  await w.edit(CUSTOMER, (s) =>
    s.collection.offers.push({
      nonce: hex('9'),
      guestId: w.roomId(A),
      name: shop[A],
      price: 120,
      currency: 'SAR',
      kind: 'total',
      slot: 'بكرة',
      submittedAt: Date.now(),
    }),
  )
  await check.release()
  const r = await pending
  assert.deepEqual([r.status, r.body], [409, { error: 'existing_offer' }])
  assert.equal((await offers(w)).length, 1)
})

test('TA-14 two partners at once: both offers kept, each announced', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const other = (await only(w, B)).id
  const results = await burst(w, [
    offer(A, id, 'k1', expires),
    offer(B, other, 'k1', expires, { price: 140 }),
  ])
  assert.deepEqual(
    results.map((r) => waApplied.parse(r).outcome),
    ['applied', 'applied'],
  )
  await w.settle(CUSTOMER)
  assert.deepEqual((await offers(w)).map((o) => o.price).sort(), [140, 150])
  assert.equal(showing(w, 150).length, 1)
  assert.equal(showing(w, 140).length, 1)
})

// ---- retries ----

test('TA-14 six different keys at once: one offer, five told it exists', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  const results = await burst(
    w,
    [1, 2, 3, 4, 5, 6].map((n) => offer(A, id, 'k' + n, expires)),
  )
  assert.equal(results.filter((r) => r.outcome === 'applied').length, 1)
  assert.equal(results.filter((r) => r.error === 'existing_offer').length, 5)
  await w.settle(CUSTOMER)
  assert.equal((await offers(w)).length, 1)
  assert.equal(showing(w).length, 1)
})

test('TA-14 retries after the notification, and of a superseded price, change nothing', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  await applied(w, offer(A, id, 'k1', expires))
  await w.settle(CUSTOMER)
  assert.equal((await applied(w, offer(A, id, 'k1', expires))).outcome, 'replayed')
  await w.settle(CUSTOMER)
  assert.equal(showing(w).length, 1)
  await w.edit(CUSTOMER, (s) => (s.collection.invites[0].requested = true))
  await applied(w, offer(A, id, 'k2', expires, { price: 140 }, 'revise_offer'))
  await w.settle(CUSTOMER)
  assert.equal((await applied(w, offer(A, id, 'k1', expires))).outcome, 'replayed')
  await w.settle(CUSTOMER)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [140],
  )
  assert.equal(showing(w, 140).length, 1)
})

// ---- a notice the customer must not lose ----

/** The only offer was withdrawn and the customer is due to hear why. */
async function decline(w: World, how: 'update' | 'timer') {
  await seed(w)
  await w.edit(CUSTOMER, (s) => {
    s.collection.offers = [
      {
        nonce: ticket[B],
        name: shop[B],
        price: 90,
        currency: 'SAR',
        kind: 'total',
        slot: 'بكرة',
        submittedAt: Date.now(),
        withdrawn: how === 'update',
      },
    ]
    if (how === 'update') {
      s.collection.update = declined
      s.collection.notifyAt = Date.now() - 1
    } else
      s.collection.appointment = {
        stage: 'waiting',
        ticket: ticket[B],
        code: 'abcdef12',
        next: Date.now() - 1,
      }
  })
  return (await only(w, A)).id
}
const notice = { update: 'اعتذر ورشة ب', timer: 'ما تأكد الموعد' }

for (const how of ['update', 'timer'] as const) {
  test('TA-14 an offer during the search for alternatives keeps the ' + how + ' notice', async (t) => {
    const w = await live(t, { ENABLE_SEARCH: 'on' })
    const id = await decline(w, how)
    const expires = (await request(w)).expires
    const model = w.hold('api.openai.com')
    await w.wake(CUSTOMER)
    await model.reached
    await applied(w, offer(A, id, 'k1', expires))
    model.release()
    await until(async () => showing(w).length > 0, 'notification')
    await w.settle(CUSTOMER)
    assert.equal(w.texts(CUSTOMER).filter((x) => x.includes(notice[how])).length, 1)
    assert.equal(showing(w).length, 1)
  })

  test('TA-14 a message during the search for alternatives keeps the ' + how + ' notice', async (t) => {
    const w = await live(t, { ENABLE_SEARCH: 'on' })
    await decline(w, how)
    const model = w.hold('api.openai.com')
    await w.wake(CUSTOMER)
    await model.reached
    await w.say(CUSTOMER, 'عروضي')
    model.release()
    await until(async () => w.texts(CUSTOMER).length >= 2, 'reply and notice')
    await w.settle(CUSTOMER)
    assert.equal(w.texts(CUSTOMER).filter((x) => x.includes(notice[how])).length, 1)
  })
}

test('TA-14 a cancellation during the search for alternatives sends nothing afterwards', async (t) => {
  const w = await live(t, { ENABLE_SEARCH: 'on' })
  await decline(w, 'update')
  const model = w.hold('api.openai.com')
  await w.wake(CUSTOMER)
  await model.reached
  await w.say(CUSTOMER, 'إلغاء الطلب')
  model.release()
  await gone(w)
  await w.settle(CUSTOMER)
  assert.equal(await request(w), undefined)
  assert.equal(w.texts(CUSTOMER).filter((x) => x.includes('اعتذر')).length, 0)
  assert.equal(w.texts(CUSTOMER).length, 1, 'only the cancellation reply')
})

// ---- isolation ----

test('TA-14 the same key on two customers and two partners never crosses accounts', async (t) => {
  const w = await live(t)
  const expires = await seed(w)
  const tickets = { [A]: hex('7'), [B]: hex('8') }
  const second = await seed(w, 'ar', [A], CUSTOMER2, tickets)
  const mine = await list(w, A)
  assert.equal(mine.length, 2)
  const firstId = mine.find((r) => r.code === ticket[A].slice(0, 8))!.id
  const secondId = mine.find((r) => r.code === tickets[A].slice(0, 8))!.id
  const other = (await only(w, B)).id
  const results = await burst(w, [
    offer(A, firstId, 'same', expires),
    offer(A, secondId, 'same', second, { price: 160 }),
    offer(B, other, 'same', expires, { price: 140 }),
    offer(B, secondId, 'same', second, { price: 1 }),
  ])
  assert.deepEqual(
    results.map((r) => r.outcome ?? r.error),
    ['applied', 'applied', 'applied', 'not_found'],
  )
  await w.settle(CUSTOMER)
  await w.settle(CUSTOMER2)
  assert.deepEqual((await offers(w)).map((o) => o.price).sort(), [140, 150])
  assert.deepEqual(
    (await offers(w, CUSTOMER2)).map((o) => o.price),
    [160],
  )
  assert.equal(showing(w, 160).length, 0)
  assert.equal(showing(w, 150, CUSTOMER2).length + showing(w, 140, CUSTOMER2).length, 0)
  const shown = JSON.stringify(await list(w, B))
  assert.ok(!shown.includes('150') && !shown.includes('160') && !shown.includes(shop[A]))

  await w.say(CUSTOMER, 'إلغاء الطلب')
  await gone(w)
  assert.deepEqual(await list(w, B), [])
  const left = await list(w, A)
  assert.deepEqual(
    left.map((r) => [r.id, r.offer?.price]),
    [[secondId, 160]],
  )
  assert.equal((await offers(w, CUSTOMER2)).length, 1)
})

test('TA-14 a shared-link quote after a portal offer is refused to the same partner', async (t) => {
  const w = await live(t)
  const { id, expires } = await open(w)
  await applied(w, offer(A, id, 'k1', expires))
  const token = (await request(w)).token
  await w.say(A, 'عرض تولاها ' + w.roomId(CUSTOMER) + '/' + token)
  await w.settle(A)
  assert.equal((await w.read(A)).guest, undefined)
  assert.deepEqual(
    (await offers(w)).map((o) => o.price),
    [150],
  )
})
