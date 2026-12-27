// TA-20: ending a request in everyday wording, with partner invitations closed. Mocked model and
// Graph only; no number here is real and nothing leaves the machine.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { A, B, CUSTOMER, OUTSIDE, sleep, until, world, type World } from './wa-partner-harness'

const open = (t: TestContext, over: Record<string, string> = {}) =>
  world(t, { PILOT_SENDERS: [A, B, OUTSIDE, CUSTOMER].join(','), ENABLE_SEARCH: 'on', ...over })
const routed = (over: Record<string, string>) => ({
  status: 'completed',
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          annotations: [],
          text: JSON.stringify({
            service: '',
            city: '',
            role: 'answer',
            language: 'ar',
            reply: 'رد النموذج.',
            publicQuery: '',
            ...over,
          }),
        },
      ],
    },
  ],
})
/** Every understanding call gets `next()`; web searches find nothing. */
function mind(w: World, next: () => Record<string, string> = () => ({})) {
  const calls = { route: 0 }
  w.answer((body) => {
    if (body.tools) return { status: 'completed', output: [] }
    calls.route++
    return routed(next())
  })
  return calls
}
async function ask(w: World, message: string, at?: number) {
  const before = w.texts(CUSTOMER).length
  await w.say(CUSTOMER, message, at)
  await until(async () => w.texts(CUSTOMER).length > before, 'a reply to ' + message)
  await w.settle(CUSTOMER)
  return w.texts(CUSTOMER).slice(before).join('\n')
}
async function preview(w: World, need: string) {
  mind(w, () => ({ role: 'quotes', publicQuery: need, service: need, city: 'الرياض' }))
  return ask(w, 'أبي ' + need)
}
/** A request with an approved link. */
async function start(w: World, need = 'صيانة مكيف في الرياض') {
  await preview(w, need)
  return (await ask(w, 'اعتمد الرابط')).match(
    /https:\/\/pilot\.example\/q\/[a-f0-9]{64}\/[a-f0-9]{32}/,
  )![0]
}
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
const nonce = () => crypto.randomUUID().replaceAll('-', '')
const state = (w: World) => w.read(CUSTOMER)
const token = async (w: World) => (await state(w)).collection?.token
const nobodyElse = (w: World) =>
  assert.equal(w.texts(A).length + w.texts(B).length + w.texts(OUTSIDE).length, 0)

test('TA-20 «خلاص ما أبي» asks which request, and only the yes that follows closes it', async (t) => {
  const w = await open(t)
  const url = await start(w)
  const calls = mind(w)
  const question = await ask(w, 'خلاص ما أبي')
  assert.match(question, /تقصد إلغاء طلب «صيانة مكيف في الرياض»/)
  assert.match(question, /«نعم»/)
  assert.ok(await token(w))
  assert.match(await ask(w, 'نعم'), /أغلقت الطلب/)
  assert.equal((await state(w)).collection, undefined)
  assert.equal(await quote(w, url, 'ورشة النور', 120), 404)
  assert.equal(calls.route, 0)
  nobodyElse(w)
})

test('TA-20 each dialect gets the question, and «لا» keeps the request', async (t) => {
  const w = await open(t)
  await start(w)
  const before = await token(w)
  const calls = mind(w)
  for (const phrase of ['خلاص مش عايز', 'خلص ما بدي ياه', 'بديش', 'ما دايرو خلاص', 'هونت']) {
    assert.match(await ask(w, phrase), /تقصد إلغاء طلب/, phrase)
    assert.match(await ask(w, 'لا'), /طلبك باقي/, phrase)
    assert.equal(await token(w), before, phrase)
  }
  assert.equal(calls.route, 0)
})

test('TA-20 a yes that does not follow the question closes nothing', async (t) => {
  const w = await open(t)
  await start(w)
  const calls = mind(w)
  await ask(w, 'خلاص ما أبي')
  await ask(w, 'عروضي')
  await ask(w, 'نعم')
  assert.ok(await token(w))
  assert.equal(calls.route, 1)
  // Sent before the question was asked, delivered after it.
  await ask(w, 'خلاص ما أبي')
  await ask(w, 'نعم', Date.now() - 60_000)
  assert.ok(await token(w))
  // Too long after the question.
  await ask(w, 'خلاص ما أبي')
  await w.edit(CUSTOMER, (s) => (s.closeAsk.until = Date.now() - 1))
  await ask(w, 'نعم')
  assert.ok(await token(w))
})

test('TA-20 an old confirmation never closes a newer request', async (t) => {
  const w = await open(t)
  await start(w)
  mind(w)
  await ask(w, 'خلاص ما أبي')
  assert.match(await ask(w, 'نعم'), /أغلقت الطلب/)
  // The same answer again, then again after a new request is opened.
  assert.match(await ask(w, 'نعم'), /أغلقت هذا الطلب قبل/)
  assert.match(await ask(w, 'أيوا'), /رد النموذج/)
  await start(w, 'نقل أثاث في الرياض')
  const next = await token(w)
  mind(w)
  await ask(w, 'نعم')
  assert.equal(await token(w), next)

  // A question about one request cannot be answered for its successor.
  await ask(w, 'خلاص ما أبي')
  await w.edit(CUSTOMER, (s) => (s.collection.token = 'f'.repeat(32)))
  assert.match(await ask(w, 'نعم'), /ما أغلقت شي/)
  assert.equal(await token(w), 'f'.repeat(32))
})

test('TA-20 a cancel command sent before the open request existed leaves it open', async (t) => {
  const w = await open(t)
  const sentEarlier = Date.now() - 60_000
  await start(w)
  const before = await token(w)
  assert.match(await ask(w, 'إلغاء الطلب', sentEarlier), /ما أقدر أتأكد إن رسالة الإلغاء/)
  assert.equal(await token(w), before)
  assert.match(await ask(w, 'إلغاء الطلب'), /أغلقت الطلب/)
})

test('TA-20 negation, a turned-down quote and a changed term keep the request', async (t) => {
  const w = await open(t)
  const url = await start(w)
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await until(async () => w.texts(CUSTOMER).at(-1)!.includes('ورشة النور'), 'the quote')
  await w.settle(CUSTOMER)
  const before = await token(w)
  const calls = mind(w)
  assert.match(await ask(w, 'لا تلغي الطلب'), /طلبك باقي/)
  const turned = await ask(w, 'ما أبي العرض الأول')
  assert.match(turned, /ما ألغيت طلبك/)
  assert.match(turned, /عروضي/)
  assert.equal(calls.route, 0)
  assert.match(await ask(w, 'ما أبي بكرة خلها الخميس'), /رد النموذج/)
  assert.equal(calls.route, 1)
  // None of the three left a question waiting for a yes.
  await ask(w, 'نعم')
  assert.equal(await token(w), before)
  assert.equal((await state(w)).collection.offers.length, 1)
})

test('TA-20 with another need open, the question names both and the yes closes one', async (t) => {
  const w = await open(t, { INTELLIGENCE: 'on' })
  await start(w)
  await w.edit(CUSTOMER, (s) => {
    const need = (id: string, goal: string) => ({
      id,
      userId: 'wa',
      goal,
      status: 'open',
      constraints: {},
      updatedAt: new Date().toISOString(),
    })
    s.needs = [need('t1', 'صيانة مكيف'), need('t2', 'سباك للمغسلة')]
  })
  const calls = mind(w)
  const question = await ask(w, 'خلاص ما أبي')
  assert.match(question, /تقصد أي طلب/)
  assert.match(question, /صيانة مكيف في الرياض/)
  assert.match(question, /سباك للمغسلة/)
  assert.equal(calls.route, 0)
  assert.match(await ask(w, 'نعم'), /أغلقت الطلب/)
  const needs = (await state(w)).needs
  assert.deepEqual(
    needs.map((n: any) => [n.id, n.status]),
    [
      ['t1', 'cancelled'],
      ['t2', 'open'],
    ],
  )

  // Naming the other need is for the intelligence module, not for the open link.
  await start(w)
  const before = await token(w)
  const later = mind(w)
  assert.doesNotMatch(await ask(w, 'ما أبي السباك'), /تقصد/)
  assert.equal(later.route >= 1, true)
  assert.equal(await token(w), before)
})

test('TA-20 an unapproved draft is asked about too, and approving it ends the question', async (t) => {
  const w = await open(t)
  await preview(w, 'صيانة مكيف في الرياض')
  mind(w)
  assert.match(await ask(w, 'مش عايز خلاص'), /تقصد إلغاء طلب «صيانة مكيف في الرياض»/)
  assert.match(await ask(w, 'اعتمد الرابط'), /\/q\//)
  await ask(w, 'نعم')
  assert.ok(await token(w))
  assert.match(await ask(w, 'إلغاء الطلب'), /أغلقت الطلب/)

  await preview(w, 'نقل أثاث في الرياض')
  mind(w)
  await ask(w, 'خلص ما بدي')
  assert.match(await ask(w, 'اي'), /أغلقت الطلب/)
  assert.equal((await state(w)).proposal, undefined)
})

test('TA-20 while an appointment awaits approval, the short question is about that', async (t) => {
  const w = await open(t)
  const url = await start(w)
  const id = nonce()
  await quote(w, url, 'ورشة النور', 120, id)
  await until(async () => w.texts(CUSTOMER).at(-1)!.includes('ورشة النور'), 'the quote')
  await w.settle(CUSTOMER)
  // Left from before invitations were closed.
  await w.edit(CUSTOMER, (s) => {
    s.collection.invites = [{ id }]
    s.collection.appointment = {
      stage: 'review',
      ticket: id,
      code: 'abcd1234',
      next: Date.now() + 300_000,
    }
  })
  mind(w)
  const question = await ask(w, 'ما أبي')
  assert.match(question, /«تراجع»/)
  assert.match(question, /«إلغاء الطلب»/)
  await ask(w, 'نعم')
  assert.ok(await token(w))
})

test('TA-20 with nothing open, «خلاص ما أبي» is left to the conversation', async (t) => {
  const w = await open(t)
  const calls = mind(w)
  assert.match(await ask(w, 'خلاص ما أبي'), /رد النموذج/)
  assert.equal(calls.route, 1)
})

test('TA-20 a quote alert waiting when the yes arrives is not sent', async (t) => {
  const w = await open(t)
  const url = await start(w)
  mind(w)
  await ask(w, 'خلاص ما أبي')
  const told = w.texts(CUSTOMER).length
  w.refuse(CUSTOMER, 429)
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await until(async () => w.refused.length === 1, 'the refused alert')
  const asked = Date.now()
  await w.say(CUSTOMER, 'نعم')
  await until(async () => w.texts(CUSTOMER).length > told, 'the cancellation reply')
  // Answered at once, not after the alert's retry delay.
  assert.ok(Date.now() - asked < 4000)
  await sleep(6500)
  await w.settle(CUSTOMER)
  const after = w.texts(CUSTOMER).slice(told)
  assert.equal(after.length, 1, after.join('\n---\n'))
  assert.match(after[0], /أغلقت الطلب/)
})

test('TA-20 a yes that lands while the alert is being sent stops its retry', async (t) => {
  const w = await open(t)
  const url = await start(w)
  mind(w)
  await ask(w, 'خلاص ما أبي')
  const told = w.texts(CUSTOMER).length
  w.refuse(CUSTOMER, 429)
  const send = w.hold('graph.facebook.com')
  assert.equal(await quote(w, url, 'ورشة النور', 120), 201)
  await send.reached
  await w.say(CUSTOMER, 'نعم')
  send.release()
  await until(async () => w.texts(CUSTOMER).length > told, 'the cancellation reply')
  await sleep(6500)
  await w.settle(CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, told + 1)
  assert.match(w.texts(CUSTOMER).at(-1)!, /أغلقت الطلب/)
})

test('TA-20 the reminder commands keep working while a request is open', async (t) => {
  const w = await open(t)
  await start(w)
  const reminder = { id: 2, due: Date.now() + 3_600_000, note: 'أتصل بالمحل', language: 'ar' }
  await w.edit(CUSTOMER, (s) => (s.reminders = [reminder]))
  mind(w)
  assert.match(await ask(w, 'ألغ التذكير ٢'), /ألغيت التذكير/)
  assert.deepEqual((await state(w)).reminders, [])
  assert.ok(await token(w))
})
