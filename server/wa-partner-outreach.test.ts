// TA-18: WhatsApp partner invitations and negotiation sit behind their own switch, closed by
// default. Partner sign-in by phone and the customer's replies keep working without it.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { A, B, CUSTOMER, hex, ticket, shop, seed, world, until, type World } from './wa-partner-harness'

const open = (t: TestContext, over: Record<string, string> = {}) =>
  world(t, { PILOT_SENDERS: [A, B, CUSTOMER].join(','), ENABLE_SEARCH: 'off', ...over })

/** Sends one WhatsApp text and returns what that number was told in answer. */
async function ask(w: World, from: string, text: string) {
  const before = w.texts(from).length
  await w.say(from, text)
  await until(async () => w.texts(from).length > before, 'a reply to ' + text)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}

async function register(w: World, number: string, name: string, closed = true) {
  const reply = await ask(w, number, 'سجلني كمزود')
  // Nothing may promise requests that will not arrive.
  if (closed) assert.match(reply, /دعوات واتساب متوقفة/)
  else assert.match(reply, /لاستقبال طلبات مطابقة/)
  const link = reply.match(/https:\/\/pilot\.example\/partner\/\S+/)![0]
  const r = await w.mf.dispatchFetch(link, {
    method: 'POST',
    headers: { origin: 'https://pilot.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      name,
      city: 'الرياض',
      service: 'صيانة مكيف',
      agree: 'yes',
    }).toString(),
  })
  assert.equal(r.status, 201)
  return r.text()
}

/** A request whose partners were invited while the switch was open, one offer in. */
async function invited(w: World) {
  await seed(w)
  await w.edit(CUSTOMER, (s) =>
    s.collection.offers.push({
      nonce: ticket[A],
      name: shop[A],
      price: 90,
      currency: 'SAR',
      kind: 'total',
      slot: 'بكرة',
      contact: A,
      coordinate: true,
      submittedAt: Date.now(),
    }),
  )
}

test('TA-18 a new request is neither offered nor sent to registered partners', async (t) => {
  const w = await open(t)
  const page = await register(w, A, 'ورشة أ')
  assert.match(page, /دعوات واتساب متوقفة/)
  await register(w, B, 'ورشة ب')
  const told = [w.texts(A).length, w.texts(B).length]

  assert.doesNotMatch(await ask(w, CUSTOMER, 'السلام عليكم'), /المسجّلين/)
  const preview = await ask(w, CUSTOMER, 'اجمع لي عروض لصيانة مكيف بالرياض')
  assert.doesNotMatch(preview, /ورشة|أرسل لهم/)
  assert.match(preview, /ما أرسلت/)
  assert.match(preview, /اعتمد الرابط/)
  assert.match(await ask(w, CUSTOMER, 'مين متاح'), /ما أرسلت/)
  assert.match(await ask(w, CUSTOMER, 'أرسل لهم'), /ما أرسلت/)
  // The customer's own link, which they share themselves, still works.
  assert.match(await ask(w, CUSTOMER, 'اعتمد الرابط'), /\/q\//)

  assert.deepEqual([w.texts(A).length, w.texts(B).length], told)
  for (const number of [A, B]) assert.deepEqual((await w.read(number)).profile.invitations, [])
})

test('TA-18 invitations already out are not negotiated, coordinated or called over WhatsApp', async (t) => {
  const w = await open(t, {
    VOICE_MODE: 'pilot',
    VOICE_RECIPIENTS: A + ',' + B,
    VAPI_PRIVATE_KEY: 'fixture-voice',
    VAPI_ASSISTANT_ID: 'assistant',
    VAPI_PHONE_NUMBER_ID: 'number',
    VAPI_OUTPUT_ID: 'output',
  })
  await invited(w)

  assert.match(await ask(w, CUSTOMER, 'اطلب تخفيض 1'), /ما أرسلت/)
  assert.match(await ask(w, CUSTOMER, 'اختر 1'), /للمقارنة فقط/)
  assert.match(await ask(w, CUSTOMER, 'اتصل رقم 2'), /متوقف/)
  assert.equal(w.texts(A).length + w.texts(B).length, 0)

  assert.match(await ask(w, B, 'متاح'), /متوقف/)
  assert.match(await ask(w, B, 'عرض bbbbbbbb | 100 ريال | بعد ساعة'), /متوقف/)
  assert.match(await ask(w, B, 'اتصل بي bbbbbbbb'), /متوقف/)

  const c = (await w.read(CUSTOMER)).collection
  assert.equal(c.offers.length, 1)
  assert.equal(c.appointment, undefined)
  assert.equal(c.call, undefined)
  assert.ok(c.invites.every((i: any) => !i.requested))
  assert.equal(w.texts(A).length, 0)
})

test('TA-18 an appointment in flight is not sent or answered, and the offer is kept', async (t) => {
  const w = await open(t)
  await invited(w)
  const appointment = (stage: string) => ({
    stage,
    ticket: ticket[A],
    code: 'abcd1234',
    next: Date.now() + 4 * 60000,
  })
  await w.edit(CUSTOMER, (s) => (s.collection.appointment = appointment('review')))
  assert.match(await ask(w, CUSTOMER, 'أكد الموعد'), /ما أرسلت/)
  let c = (await w.read(CUSTOMER)).collection
  assert.equal(c.appointment, undefined)
  assert.ok(!c.offers[0].withdrawn)
  assert.equal(w.texts(A).length, 0)

  await w.edit(CUSTOMER, (s) => (s.collection.appointment = appointment('waiting')))
  await w.edit(A, (s) => (s.profile.invitations[0].code = 'abcd1234'))
  assert.match(await ask(w, A, 'أوافق abcd1234'), /متوقف/)
  c = (await w.read(CUSTOMER)).collection
  assert.equal(c.appointment.stage, 'waiting')
})

test('TA-18 the partner’s room sends nothing whoever asks, and only “on” opens it', async (t) => {
  // A value that merely looks true does not open the switch.
  const w = await open(t, { PARTNER_WHATSAPP_OUTREACH: 'true' })
  await invited(w)
  const owner = w.roomId(CUSTOMER)
  const calls = {
    invite: { providerKey: hex('c'), ticket: hex('9'), owner, followup: false },
    coordinate: {
      owner,
      ticket: ticket[A],
      providerKey: hex('c'),
      code: 'abcd1234',
      message: 'طلب تأكيد',
    },
    dial: { owner, ticket: ticket[A], providerKey: hex('c'), summary: 'صيانة' },
  }
  for (const [path, body] of Object.entries(calls)) {
    const r = await w
      .room(A)
      .fetch('https://chat.internal/' + path, { method: 'POST', body: JSON.stringify(body) })
    assert.equal(r.status, 403, path)
  }
  assert.equal(w.texts(A).length, 0)
  assert.equal((await w.read(A)).profile.invitations.length, 1)
})

test('TA-18 with the switch on, invitations go out as before', async (t) => {
  const w = await open(t, { PARTNER_WHATSAPP_OUTREACH: 'on' })
  assert.doesNotMatch(await register(w, A, 'ورشة أ', false), /دعوات واتساب متوقفة/)
  assert.match(await ask(w, CUSTOMER, 'اجمع لي عروض لصيانة مكيف بالرياض'), /ورشة أ[\s\S]*أرسل لهم/)
  const before = w.texts(A).length
  await ask(w, CUSTOMER, 'أرسل لهم')
  await until(async () => w.texts(A).length > before, 'the invitation')
  assert.match(w.texts(A).at(-1)!, /\/bid\//)
  assert.ok((await w.read(CUSTOMER)).collection.since)
})
