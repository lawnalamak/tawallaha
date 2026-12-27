// TA-22: a late «ميزانيتي» must not undo a newer budget, and a late «طلب جديد» must not act on a
// newer approved link. Send times and arrival order are set by hand; model and Graph are mocked.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { quoteCommand } from './wa/quotes'
import { A, B, CUSTOMER, OUTSIDE, until, world, type World } from './wa-partner-harness'

const open = (t: TestContext, extra: Record<string, unknown> = {}) =>
  world(t, { PILOT_SENDERS: [A, B, OUTSIDE, CUSTOMER].join(','), ...extra })

const furniture = 'اجمع لي عروض لنقل عفش في الرياض'
const budget = (n: number) => 'ميزانيتي ' + n + ' ريال سعودي'
const lateBudget = /ما أقدر أتأكد إن رسالة الميزانية/
const lateChange = /ما أقدر أتأكد إن رسالتك/

/** `ago` is how many seconds before now Meta says the message was sent. */
async function send(w: World, message: string, ago?: number) {
  const before = w.texts(CUSTOMER).length
  await w.say(CUSTOMER, message, ago === undefined ? undefined : Date.now() - ago * 1000)
  await until(async () => w.texts(CUSTOMER).length > before, 'a reply to ' + message)
  await w.settle(CUSTOMER)
  return w.texts(CUSTOMER).slice(before).join('\n')
}
async function sameSecond(w: World, messages: string[]) {
  const at = Date.now()
  const replies: string[] = []
  for (const message of messages) {
    const before = w.texts(CUSTOMER).length
    await w.say(CUSTOMER, message, at)
    await until(async () => w.texts(CUSTOMER).length > before, 'a reply to ' + message)
    await w.settle(CUSTOMER)
    replies.push(w.texts(CUSTOMER).slice(before).join('\n'))
  }
  return replies
}
const state = (w: World) => w.read(CUSTOMER)
const draft = async (w: World) => (await state(w)).proposal
const link = async (w: World) => (await state(w)).collection
const amount = async (w: World) => {
  const s = await state(w)
  return (s.collection ?? s.proposal)?.budget?.amount
}

test('a budget sent before a newer one does not replace it on a draft', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, budget(900))
  assert.match(await send(w, budget(500), 15), lateBudget)
  // Commands exist in Arabic and English only: the request's language says what to answer in
  assert.match(await send(w, 'budget 400 SAR', 20), lateBudget)
  assert.equal(await amount(w), 900)
})

test('a budget sent before a newer one does not replace it on an approved link', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  // As if approved 20 seconds ago
  await w.edit(CUSTOMER, (s) => (s.collection.since -= 20))
  await send(w, budget(900))
  assert.match(await send(w, budget(500), 10), lateBudget)
  assert.equal(await amount(w), 900)
})

test('a budget sent before the draft or link opened sets nothing', async (t) => {
  const w = await open(t)
  await send(w, furniture, 20)
  assert.match(await send(w, budget(500), 30), lateBudget)
  assert.equal(await amount(w), undefined)
  await send(w, 'اعتمد الرابط')
  assert.match(await send(w, budget(500), 10), lateBudget)
  assert.equal(await amount(w), undefined)
})

test('an equal timestamp does not set or replace a budget', async (t) => {
  const w = await open(t)
  const [, first] = await sameSecond(w, [furniture, budget(500)])
  assert.match(first, lateBudget)
  assert.equal(await amount(w), undefined)
  const [, second] = await sameSecond(w, [budget(700), budget(800)])
  assert.match(second, lateBudget)
  assert.equal(await amount(w), 700)
})

test('budgets in order both apply, and the last one stays', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, budget(500), 20)
  await send(w, budget(900), 10)
  assert.equal(await amount(w), 900)
})

test('a repeated delivery is silent and a replayed budget does not return', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const sent = Date.now() - 20000
  await w.say(CUSTOMER, budget(500), sent, 'dup.1')
  await w.settle(CUSTOMER)
  await send(w, budget(900))
  const replies = w.texts(CUSTOMER).length
  await w.say(CUSTOMER, budget(500), sent, 'dup.1')
  await w.settle(CUSTOMER)
  assert.equal(w.texts(CUSTOMER).length, replies)
  // The same words and send time under a new id
  assert.match(await send(w, budget(500), 20), lateBudget)
  assert.equal(await amount(w), 900)
})

test('the newer budget goes with the approval and stays protected', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, budget(900), 20)
  await send(w, 'اعتمد الرابط')
  assert.equal((await link(w)).budget.amount, 900)
  // Opened before the late message below: only the newer budget stands in its way
  await w.edit(CUSTOMER, (s) => (s.collection.since -= 40))
  assert.match(await send(w, budget(500), 25), lateBudget)
  assert.equal(await amount(w), 900)
})

test('a late edit does not drop or replace a newer budget', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, budget(900))
  await send(w, 'عدّل الطلب نقل عفش من الرياض إلى جدة', 10)
  assert.ok((await draft(w)).summary.includes('جدة'))
  assert.equal(await amount(w), 900)
  await send(w, 'عدّل الطلب نقل عفش من الرياض إلى الدمام ' + budget(500), 5)
  assert.ok((await draft(w)).summary.includes('الدمام'))
  assert.equal(await amount(w), 900)
  // The kept budget is still protected after the edit
  assert.match(await send(w, budget(400), 3), lateBudget)
  assert.equal(await amount(w), 900)
})

test('a draft saved without a time refuses a budget from before it', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await w.edit(CUSTOMER, (s) => {
    delete s.proposal.since
    delete s.proposal.rev
    s.proposal.until -= 5000
  })
  assert.match(await send(w, budget(500), 60), lateBudget)
  await send(w, budget(700))
  assert.equal(await amount(w), 700)
})

const held = async (w: World) => {
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  await w.edit(CUSTOMER, (s) => {
    s.history = [{ role: 'user', content: 'سطر محفوظ' }]
  })
  return (await link(w)).token as string
}

test('a «طلب جديد» sent before the approval leaves the link and the chat as they were', async (t) => {
  const w = await open(t)
  const token = await held(w)
  for (const [message, reply] of [
    ['طلب جديد', lateChange],
    ['طلب جديد: أبي نقل عفش', lateChange],
    ['new request paint my house', /so nothing was changed/],
    ['نئی درخواست', /کچھ تبدیل نہیں کیا/],
    ['नई रिक्वेस्ट', /कुछ नहीं बदला/],
    ['নতুন অনুরোধ', /কিছু বদলাইনি/],
  ] as const) {
    assert.match(await send(w, message, 40), reply, message)
    const s = await state(w)
    assert.equal(s.collection.token, token, message)
    assert.ok(
      s.history.some((x: any) => x.content === 'سطر محفوظ'),
      message,
    )
  }
})

test('a «طلب جديد» in the same second as the approval is not proof it came after', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  const [, reply] = await sameSecond(w, ['اعتمد الرابط', 'طلب جديد'])
  assert.match(reply, lateChange)
  assert.ok(await link(w))
})

test('a newer «طلب جديد» still starts over in the chat and keeps the link', async (t) => {
  const w = await open(t)
  const token = await held(w)
  assert.doesNotMatch(await send(w, 'طلب جديد'), lateChange)
  const s = await state(w)
  assert.equal(s.collection.token, token)
  assert.ok(!s.history.some((x: any) => x.content === 'سطر محفوظ'))
})

test('wiping the chat and stopping alerts stay available however late they arrive', async (t) => {
  const w = await open(t)
  for (const message of ['امسح المحادثة', 'ابدأ من جديد', 'clear chat', 'توقف', 'stop']) {
    await held(w)
    await send(w, message, 40)
    assert.equal(await link(w), undefined, message)
  }
})

test('a late «طلب جديد» waiting in the queue does not drop a reply being retried', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  const before = w.texts(CUSTOMER).length
  w.refuse(CUSTOMER, 429)
  const gate = w.hold('graph.facebook.com')
  await w.say(CUSTOMER, budget(900))
  await gate.reached
  await w.say(CUSTOMER, 'طلب جديد', Date.now() - 40000)
  gate.release()
  await until(async () => w.texts(CUSTOMER).length === before + 2, 'both replies')
  assert.match(w.texts(CUSTOMER)[before], /ميزانيتك الخاصة/)
  assert.match(w.texts(CUSTOMER)[before + 1], lateChange)
})

const languages = {
  ar: /ما أقدر أتأكد/,
  en: /I cannot tell/,
  ur: /یقین/,
  hi: /पक्का/,
  bn: /নিশ্চিত/,
  'hi-Latn': /pakka/,
  'bn-Latn': /nishchit/,
}
const saved = (language: string) => ({
  proposal: {
    summary: 'نقل عفش في الرياض',
    language,
    until: Date.now() + 600000,
    since: 100,
    rev: 'r',
  },
})

test('the retry message is in the language of the request', () => {
  for (const command of ['cancel request', 'approve link', 'budget 500 SAR']) {
    const seen = new Set<string>()
    for (const [language, words] of Object.entries(languages)) {
      const s = saved(language)
      const reply = quoteCommand(s, command, Date.now(), 'https://x/q', 50)!
      assert.match(reply, words, language + ' ' + command)
      assert.deepEqual({ ...s.proposal, until: 0 }, { ...saved(language).proposal, until: 0 })
      seen.add(reply)
    }
    assert.equal(seen.size, Object.keys(languages).length, command)
  }
})

test('words the customer wrote decide the language over the saved request', () => {
  const s = saved('en')
  assert.match(quoteCommand(s, 'إلغاء الطلب', Date.now(), 'https://x/q', 50)!, languages.ar)
  assert.match(quoteCommand(saved('ar'), 'إلغاء الطلب', Date.now(), 'https://x/q', 50)!, languages.ar)
})

test('a late pick is answered in the language of the request', async (t) => {
  const w = await open(t)
  await send(w, furniture, 30)
  await send(w, 'اعتمد الرابط')
  await w.edit(CUSTOMER, (s) => {
    s.collection.language = 'ur'
    s.collection.offers = [
      { name: 'ورشة', price: 100, currency: 'SAR', kind: 'total', slot: 'غدا', nonce: 'a'.repeat(32) },
    ]
  })
  assert.match(await send(w, 'choose 1', 30), languages.ur)
  assert.match(await send(w, 'اختر 1', 30), languages.ar)
})

// The switch is on in this local mock only, to reach the other path that turns a draft into a link
test('the budget keeps its time when a draft becomes invitations', async (t) => {
  const w = await open(t, { PARTNER_WHATSAPP_OUTREACH: 'on', ENABLE_SEARCH: 'off' })
  const told = w.texts(A).length
  await w.say(A, 'سجلني كمزود')
  await until(async () => w.texts(A).length > told, 'the registration link')
  await w.settle(A)
  const form = w
    .texts(A)
    .at(-1)!
    .match(/https:\/\/pilot\.example\/partner\/\S+/)![0]
  const registered = await w.mf.dispatchFetch(form, {
    method: 'POST',
    headers: { origin: 'https://pilot.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      name: 'ورشة أ',
      city: 'الرياض',
      service: 'صيانة مكيف',
      agree: 'yes',
    }).toString(),
  })
  assert.equal(registered.status, 201)

  assert.match(await send(w, 'اجمع لي عروض لصيانة مكيف بالرياض', 30), /ورشة أ/)
  await send(w, budget(900))
  await send(w, 'أرسل لهم')
  assert.ok((await link(w))?.invites?.length, 'invitations were prepared')
  await w.edit(CUSTOMER, (s) => (s.collection.since -= 40))
  assert.match(await send(w, budget(500), 20), lateBudget)
  assert.equal((await link(w)).budget.amount, 900)
})
