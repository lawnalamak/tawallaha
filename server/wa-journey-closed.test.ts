// TA-19: a customer's journey from a free request to collected quotes while partner invitations are
// closed. Mocked model and Graph only; no number here is real and nothing leaves the machine.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { A, B, CUSTOMER, OUTSIDE, seed, sleep, until, world, type World } from './wa-partner-harness'

const SECOND = '966522222222'
const open = (t: TestContext, over: Record<string, string> = {}) =>
  world(t, {
    PILOT_SENDERS: [A, B, OUTSIDE, CUSTOMER, SECOND].join(','),
    ENABLE_SEARCH: 'on',
    ...over,
  })

const text = (value: string, annotations: object[] = []) => ({
  type: 'message',
  content: [{ type: 'output_text', text: value, annotations }],
})
const completed = (...output: object[]) => ({ status: 'completed', output })
const source = 'https://example.com/cooling'
const found = () =>
  completed(
    { type: 'web_search_call', status: 'completed', action: { sources: [{ url: source }] } },
    text('ورشة البرودة تقدم صيانة مكيف [المصدر](' + source + ')', [
      { type: 'url_citation', url: source },
    ]),
  )
const routed = (over: Record<string, string>) =>
  completed(
    text(
      JSON.stringify({
        service: '',
        city: '',
        role: 'answer',
        language: 'ar',
        reply: 'تمام.',
        publicQuery: '',
        ...over,
      }),
    ),
  )
const quoting = (need: string) =>
  routed({ role: 'quotes', publicQuery: need, service: need, city: 'الرياض' })
/** Routes each understanding call with `route`; a web search always finds one business. */
function mind(w: World, route: () => object) {
  const calls = { route: 0, search: 0 }
  w.answer((body) => {
    if (body.tools) return (calls.search++, found())
    calls.route++
    return route()
  })
  return calls
}

/** Sends one WhatsApp text and returns what that number was told in answer. */
async function ask(w: World, from: string, message: string) {
  const before = w.texts(from).length
  await w.say(from, message)
  await until(async () => w.texts(from).length > before, 'a reply to ' + message)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}
const link = (reply: string) =>
  reply.match(/https:\/\/pilot\.example\/q\/[a-f0-9]{64}\/[a-f0-9]{32}/)![0]
/** Free wording to a shareable link. */
async function start(w: World, from: string, message: string, need: string) {
  mind(w, () => quoting(need))
  const preview = await ask(w, from, message)
  assert.match(preview, /ما أرسلت/)
  assert.match(preview, /اعتمد الرابط/)
  assert.doesNotMatch(preview, /أرسل لهم/)
  return link(await ask(w, from, 'اعتمد الرابط'))
}
const nonce = () => crypto.randomUUID().replaceAll('-', '')
async function quote(w: World, url: string, name: string, price: number, id = nonce()) {
  const r = await w.mf.dispatchFetch(url, {
    method: 'POST',
    headers: { origin: 'https://pilot.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      nonce: id,
      name,
      kind: 'total',
      price: String(price),
      currency: 'SAR',
      slot: 'بعد ساعة',
      agree: 'yes',
    }).toString(),
  })
  return r.status
}
/** Lets every due alarm on this room run, more than once. */
async function ring(w: World, number: string) {
  for (let i = 0; i < 2; i++) {
    await w.wake(number)
    await sleep(250)
  }
  await w.settle(number)
}

test('TA-19 a free request becomes a link, and quotes reach the customer once each', async (t) => {
  const w = await open(t)
  const url = await start(
    w,
    CUSTOMER,
    'مكيفي ما يبرد وأبي أحد يصلحه، أنا بالرياض',
    'صيانة مكيف في الرياض',
  )
  // Nothing has arrived, and the status comes from the record, not from the model.
  const calls = mind(w, () => routed({ reply: 'تواصلنا مع المحلات وبانتظار ردهم.' }))
  const waiting = await ask(w, CUSTOMER, 'وش صار على طلبي؟')
  assert.match(waiting, /ما وصل عرض/)
  assert.ok(waiting.includes(url))
  assert.equal(calls.route, 0)

  const told = w.texts(CUSTOMER).length
  const id = nonce()
  assert.equal(await quote(w, url, 'ورشة النور', 120, id), 201)
  await until(async () => w.texts(CUSTOMER).length > told, 'the first quote')
  assert.equal(await quote(w, url, 'ورشة النور', 120, id), 200)
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told + 1)
  assert.match(w.texts(CUSTOMER).at(-1)!, /ورشة النور[\s\S]*120/)
  assert.doesNotMatch(w.texts(CUSTOMER).at(-1)!, /حجزت|تواصلت مع|أرسلت/)

  // A shop the customer sent the link to answers in WhatsApp, without registering.
  const ref = url.split('/q/')[1]
  await ask(w, OUTSIDE, 'عرض تولاها ' + ref)
  const code = ref.split('/')[1].slice(0, 8)
  assert.match(
    await ask(w, OUTSIDE, 'عرض ' + code + ' | ورشة الأفق | ١٠٠ ريال | بعد ساعتين'),
    /ما تم حجز/,
  )
  await until(async () => w.texts(CUSTOMER).length > told + 1, 'the second quote')
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told + 2)
  assert.match(w.texts(CUSTOMER).at(-1)!, /ورشة الأفق/)
  const status = await ask(w, CUSTOMER, 'عروضي')
  assert.match(status, /ورشة النور[\s\S]*ورشة الأفق/)
  assert.doesNotMatch(status, /ما وصل عرض/)
  // Registered partners heard nothing at all.
  assert.equal(w.texts(A).length + w.texts(B).length, 0)
})

test('TA-19 a quote alert waiting to be retried is dropped once the request is cancelled', async (t) => {
  const w = await open(t)
  const url = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  w.refuse(CUSTOMER, 429)
  const told = w.texts(CUSTOMER).length
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await until(async () => w.refused.length === 1, 'the refused alert')
  await w.say(CUSTOMER, 'إلغاء الطلب')
  await until(async () => w.texts(CUSTOMER).length > told, 'the cancellation reply')
  await sleep(6500)
  await w.settle(CUSTOMER)
  const after = w.texts(CUSTOMER).slice(told)
  assert.equal(after.length, 1, after.join('\n---\n'))
  assert.match(after[0], /أغلقت الطلب/)
  assert.doesNotMatch(after[0], /ورشة النور/)
})

test('TA-19 a cancellation that arrives while the alert is being sent also stops its retry', async (t) => {
  const w = await open(t)
  const url = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  const told = w.texts(CUSTOMER).length
  w.refuse(CUSTOMER, 429)
  const send = w.hold('graph.facebook.com')
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await send.reached
  await w.say(CUSTOMER, 'Cancel request')
  const asked = Date.now()
  send.release()
  await until(async () => w.texts(CUSTOMER).length > told, 'the cancellation reply')
  // Answered at once, not after the alert's retry delay.
  assert.ok(Date.now() - asked < 4000)
  await sleep(6500)
  await w.settle(CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told + 1)
  assert.doesNotMatch(w.texts(CUSTOMER).at(-1)!, /ورشة النور/)
})

test('TA-19 a refused quote alert is retried once, and a reminder survives a cancellation', async (t) => {
  const w = await open(t)
  const url = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  w.refuse(CUSTOMER, 429)
  const told = w.texts(CUSTOMER).length
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await until(async () => w.texts(CUSTOMER).length > told, 'the retried alert')
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told + 1)

  await w.edit(CUSTOMER, (s) => {
    s.reminders = [{ id: 1, due: Date.now() - 1, note: 'أتصل بالمحل', language: 'ar' }]
    s.recipient = CUSTOMER
  })
  w.refuse(CUSTOMER, 429)
  await w.wake(CUSTOMER)
  await until(async () => w.refused.length === 2, 'the refused reminder')
  await w.say(CUSTOMER, 'إلغاء الطلب')
  await until(async () => w.texts(CUSTOMER).some((m) => m.includes('أتصل بالمحل')), 'the reminder')
  await until(async () => w.texts(CUSTOMER).at(-1)!.includes('أغلقت الطلب'), 'the cancellation')
})

test('TA-19 one customer’s requests follow one another without mixing', async (t) => {
  const w = await open(t)
  const first = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  // A second need while the first is open changes nothing.
  mind(w, () => quoting('نقل أثاث في الرياض'))
  assert.match(await ask(w, CUSTOMER, 'وبعد أبي أنقل عفشي بالرياض'), /عندك رابط نشط/)
  assert.equal((await w.read(CUSTOMER)).collection.summary, 'صيانة مكيف في الرياض')
  assert.match(await ask(w, CUSTOMER, 'إلغاء الطلب'), /أغلقت الطلب/)

  const second = await start(w, CUSTOMER, 'أبي أنقل عفشي بالرياض', 'نقل أثاث في الرياض')
  assert.notEqual(second, first)
  const told = w.texts(CUSTOMER).length
  assert.equal(await quote(w, first, 'ورشة قديمة', 90), 404)
  const ref = first.split('/q/')[1]
  assert.match(await ask(w, OUTSIDE, 'عرض تولاها ' + ref), /الطلب مغلق/)
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told)
  assert.equal(await quote(w, second, 'ناقل الحي', 300), 201)
  await until(async () => w.texts(CUSTOMER).length > told, 'the new quote')
  assert.match(w.texts(CUSTOMER).at(-1)!, /نقل أثاث[\s\S]*ناقل الحي/)
  assert.doesNotMatch(w.texts(CUSTOMER).at(-1)!, /ورشة قديمة|صيانة مكيف/)
})

test('TA-19 two customers keep their own quotes, alerts and cancellation', async (t) => {
  const w = await open(t)
  const one = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  const two = await start(w, SECOND, 'أبي سباك بالرياض', 'سباك في الرياض')
  const told = [w.texts(CUSTOMER).length, w.texts(SECOND).length]
  assert.equal(await quote(w, one, 'ورشة النور', 120), 201)
  await until(async () => w.texts(CUSTOMER).length > told[0], 'the first customer’s quote')
  await ring(w, SECOND)
  assert.equal(w.texts(SECOND).length, told[1])
  assert.match(await ask(w, CUSTOMER, 'إلغاء الطلب'), /أغلقت الطلب/)
  assert.equal(await quote(w, two, 'سباك الحي', 80), 201)
  await until(async () => w.texts(SECOND).length > told[1], 'the second customer’s quote')
  assert.match(w.texts(SECOND).at(-1)!, /سباك الحي/)
  assert.doesNotMatch(w.texts(SECOND).at(-1)!, /ورشة النور/)
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told[0] + 2)
  assert.equal((await w.read(SECOND)).collection.offers.length, 1)
})

test('TA-19 with the partner directory down, the customer is still searched for and answered', async (t) => {
  // Open on purpose: closed, the directory is never consulted.
  const w = await open(t, { PARTNER_WHATSAPP_OUTREACH: 'on' })
  await w.named('network/v1/11/22').fetch('https://test.internal/fail', {
    method: 'POST',
    body: '/directory',
  })
  const calls = mind(w, () => quoting('صيانة مكيف في الرياض'))
  const reply = await ask(w, CUSTOMER, 'أبي فني مكيف بالرياض')
  assert.match(reply, /تعذّر التحقق من المزوّدين/)
  assert.match(reply, /ورشة البرودة/)
  assert.match(reply, /اعتمد الرابط/)
  assert.equal(calls.search, 1)
  assert.match(await ask(w, CUSTOMER, 'اعتمد الرابط'), /\/q\//)
})

test('TA-19 failed invitations from before end in one search and an honest alert', async (t) => {
  const w = await open(t)
  await seed(w)
  await w.edit(CUSTOMER, (s) => {
    for (const i of s.collection.invites) i.delivery = 'failed'
    s.collection.checkAt = Date.now() - 1
    s.recipient = CUSTOMER
  })
  const calls = mind(w, () => routed({}))
  await w.wake(CUSTOMER)
  await until(async () => w.texts(CUSTOMER).length === 1, 'the alert')
  await ring(w, CUSTOMER)
  const [alert, ...more] = w.texts(CUSTOMER)
  assert.deepEqual(more, [])
  assert.match(alert, /تعذّر تسليم الدعوات/)
  assert.match(alert, /ورشة البرودة/)
  assert.match(alert, /ما أرسلت طلبك لأي جهة جديدة/)
  assert.equal(calls.search, 1)
  assert.equal(w.texts(A).length + w.texts(B).length, 0)
})

test('TA-19 a cancellation during that search leaves only the cancellation', async (t) => {
  const w = await open(t)
  await seed(w)
  await w.edit(CUSTOMER, (s) => {
    s.collection.checkAt = Date.now() - 1
    s.recipient = CUSTOMER
  })
  mind(w, () => routed({}))
  const search = w.hold('api.openai.com')
  await w.wake(CUSTOMER)
  await search.reached
  await w.say(CUSTOMER, 'إلغاء الطلب')
  search.release()
  await until(async () => w.texts(CUSTOMER).length >= 1, 'the cancellation reply')
  await ring(w, CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, 1, w.texts(CUSTOMER).join('\n---\n'))
  assert.match(w.texts(CUSTOMER)[0], /أغلقت الطلب/)
})

test('TA-19 the model cannot tell a customer it contacted or booked anyone', async (t) => {
  const w = await open(t)
  let reply = ''
  mind(w, () => routed({ reply }))
  for (const claim of [
    'تمام، حجزت.',
    'كلمنا المحل، وبيجيك الفني الساعة ٥.',
    'أرسلتها لهم.',
    'المحل بيتواصلون معك قريب.',
  ]) {
    reply = claim
    const told = await ask(w, CUSTOMER, 'خلصت الموضوع؟')
    assert.match(told, /ما تواصلت مع أي جهة وما حجزت/, claim)
    assert.ok(!told.includes(claim), claim)
  }
})

test('TA-19 a partner who cannot be reached does not hold back the customer', async (t) => {
  const w = await open(t)
  const url = await start(w, CUSTOMER, 'أبي فني مكيف بالرياض', 'صيانة مكيف في الرياض')
  // Every message to the shop fails, from the form to the confirmation of its quote.
  w.refuse(OUTSIDE, 500, 500, 500, 500)
  const ref = url.split('/q/')[1]
  const code = ref.split('/')[1].slice(0, 8)
  const told = w.texts(CUSTOMER).length
  for (const message of ['عرض تولاها ' + ref, 'عرض ' + code + ' | ورشة الأفق | ١٠٠ ريال | بعد ساعتين']) {
    const before = w.refused.length
    await w.say(OUTSIDE, message)
    await until(async () => w.refused.length > before, 'the refused send')
    await w.settle(OUTSIDE)
  }
  await until(async () => w.texts(CUSTOMER).length > told, 'the quote')
  assert.equal(w.texts(OUTSIDE).length, 0)
  assert.match(w.texts(CUSTOMER).at(-1)!, /ورشة الأفق/)
  const calls = mind(w, () => routed({ role: 'search', publicQuery: 'فني مكيف بالرياض' }))
  assert.match(await ask(w, CUSTOMER, 'دور لي فني مكيف بالرياض'), /ورشة البرودة/)
  assert.equal(calls.search, 1)
})
