// Independent checks on the integrated reply path (integration/wa-conversation-quality-29, 08f02f1):
// amounts and cities across requests and customers, and shops' automatic messages. Every phrase is
// synthetic. The real worker runs; the model and Meta are mocked, so nothing here measures how a
// real model understands.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { world, sleep, type World } from './wa-partner-harness.js'

const env = { AUDIENCE: 'public', PUBLIC_FROM: '2026-01-01T00:00:00Z', ENABLE_SEARCH: 'on' }
const answer = (value: object) => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
})
const route = (extra: object) => ({
  service: '',
  city: '',
  role: 'answer',
  language: 'ar',
  reply: 'تمام.',
  publicQuery: '',
  ...extra,
})
const found = {
  status: 'completed',
  output: [
    { type: 'web_search_call', status: 'completed', action: { sources: [] } },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'نتيجة منشورة',
          annotations: [{ type: 'url_citation', url: 'https://example.com/listing' }],
        },
      ],
    },
  ],
}
const western = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))

/** Mocks the model; `decide` sees what the router was given for the latest message. */
function mock(w: World, decide: (input: string) => object) {
  const routed: string[] = []
  const searched: string[] = []
  w.answer((body: any) => {
    if (body.tools) {
      searched.push(western(String(body.input)))
      return found
    }
    const name = body.text?.format?.name
    if (name === 'offer_breakdown') return answer({ sameScope: false, offers: [] })
    if (name !== 'concierge') return { status: 'completed', output: [] }
    const input = JSON.stringify(body.input)
    routed.push(input)
    return answer(route(decide(input)))
  })
  return { routed, searched }
}
const search = (publicQuery: string) => ({ role: 'search', reply: '', publicQuery })
let numbers = 0
const fresh = () => '96655' + String(1000000 + numbers++)
async function send(w: World, from: string, text: string) {
  await w.say(from, text)
  await w.settle(from)
}

// ---- One customer, two requests ----

/** Says `first`, then `second`; the model answers the second with `query`. Returns what was searched for it. */
async function twoRequests(w: World, first: [string, string], second: string, query: string) {
  let query1 = true
  const m = mock(w, () => (query1 ? search(first[1]) : search(query)))
  const from = fresh()
  await send(w, from, first[0])
  query1 = false
  m.searched.length = 0
  await send(w, from, second)
  // Without the first request in the router's input, a carry-over check would prove nothing.
  assert.ok(m.routed.at(-1)!.includes(first[0]), 'the first request is in context')
  return m.searched
}
const flat: [string, string] = [
  'أبغى استوديو للإيجار في الهفوف بحدود ١٨ ألف',
  'استوديو للإيجار في الهفوف ١٨ ألف',
]

test('two requests: an amount the customer never wrote is not searched', async (t) => {
  const w = await world(t, env)
  for (const wrong of ['90000', '٩٠٠٠٠', '۹۰۰۰۰'])
    assert.deepEqual(
      await twoRequests(
        w,
        flat,
        'وأبي مكتب للإيجار في ينبع بحدود ٤٥٠٠٠',
        `مكتب للإيجار في ينبع ${wrong}`,
      ),
      [],
    )
})
test('two requests: the new amount and city are searched as written', async (t) => {
  const w = await world(t, env)
  assert.deepEqual(
    await twoRequests(w, flat, 'وأبي مكتب للإيجار في ينبع بحدود ٤٥٠٠٠', 'مكتب للإيجار في ينبع ٤٥٠٠٠'),
    ['مكتب للإيجار في ينبع 45000'],
  )
})
test('two requests: the first request’s amount does not enter the second search', async (t) => {
  const w = await world(t, env)
  const searched = await twoRequests(w, flat, 'وأبي مكتب للإيجار في ينبع', 'مكتب للإيجار في ينبع 18 ألف')
  assert.deepEqual(searched, ['مكتب للإيجار في ينبع'])
})
test(
  'two requests: the first request’s city does not replace the second one’s',
  async (t) => {
    const w = await world(t, env)
    const searched = await twoRequests(w, flat, 'وأبي مكتب للإيجار في ينبع', 'مكتب للإيجار في الهفوف')
    assert.ok(
      searched.every((q) => !q.includes('الهفوف')),
      searched.join(),
    )
  },
)
test('a city the customer never wrote is not dropped to search everywhere', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => search('مكتب للإيجار مفروش دور أرضي تبوك'))
  await send(w, fresh(), 'أبي مكتب للإيجار مفروش دور أرضي في ينبع')
  assert.deepEqual(m.searched, [])
})
test('a changed amount written in words is not dropped from the search', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => search('مكتب للإيجار مفروش في ينبع بحدود تسعين ألف'))
  await send(w, fresh(), 'أبي مكتب للإيجار مفروش في ينبع بحدود أربعين ألف')
  assert.deepEqual(m.searched, [])
})

// ---- Two customers ----

const one = { said: 'أبي ثلاجة مستعملة في الدوادمي بحدود ٦٥٠', query: 'ثلاجة مستعملة في الدوادمي ٦٥٠' }
const two = { said: 'أبي غسالة مستعملة في القنفذة بحدود ٣٧٥', query: 'غسالة مستعملة في القنفذة ٣٧٥' }

test('two customers at once: each search, reply and model input stays its own', async (t) => {
  const w = await world(t, env)
  const m = mock(w, (input) => search(input.includes('القنفذة') ? two.query : one.query))
  const [a, b] = [fresh(), fresh()]
  await Promise.all([w.say(a, one.said), w.say(b, two.said)])
  await Promise.all([w.settle(a), w.settle(b)])
  await send(w, a, 'خلها بحدود ٧٠٠')
  assert.ok(m.routed.every((i) => !(i.includes('الدوادمي') && i.includes('القنفذة'))))
  assert.ok(m.searched.every((q) => !(q.includes('الدوادمي') && q.includes('375'))))
  assert.ok(m.searched.every((q) => !(q.includes('القنفذة') && q.includes('650'))))
  assert.equal(w.texts(a).length, 2)
  assert.equal(w.texts(b).length, 1)
})
test('two customers: one customer’s city and amount are not searched for the other', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => search(one.query))
  const [a, b] = [fresh(), fresh()]
  await send(w, a, one.said)
  m.searched.length = 0
  await send(w, b, two.said)
  assert.ok(
    m.searched.every((q) => !q.includes('الدوادمي') && !q.includes('650')),
    m.searched.join(),
  )
  assert.ok(!m.routed.at(-1)!.includes('الدوادمي'))
})

// ---- Shops’ automatic messages ----

const notices = [
  'أهلاً بك في صيدلية الندى، سيتم الرد عليك في أقرب وقت.',
  'أهلاً بكم في معرض السنابل، نحن خارج أوقات الدوام وسنرد عليكم غداً.',
  'مرحباً بكم، وصلتنا رسالتكم وسيتم الرد عليكم في أقرب وقت.',
  'حياك الله في مخبز الروابي، دوامنا من ٦ صباحاً إلى ١١ مساءً وسيتم الرد عليك.',
  'ساعات العمل من السبت الى الخميس من ٨ صباحا الى ١٠ مساء',
  'Thank you for contacting Palm Garage. We are outside our working hours and will reply soon.',
  'We have received your message and we will get back to you shortly.',
]
// In a greeting, «بكم» is not a price question.
for (const [i, notice] of [...notices, 'أهلاً بكم، سيتم الرد عليكم في أقرب وقت.'].entries()) {
  test(`automatic message ${i + 1} gets no reply and calls no model`, async (t) => {
    const w = await world(t, env)
    const m = mock(w, () => ({}))
    const from = fresh()
    await w.say(from, notice)
    await sleep(1200)
    assert.deepEqual(w.texts(from), [], notice)
    assert.equal(m.routed.length, 0, notice)
  })
}

test('a shop’s message to one customer never reaches another customer’s model input', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => ({ reply: 'تمام.' }))
  const [a, b] = [fresh(), fresh()]
  await w.say(a, notices[0])
  await send(w, b, 'متى يفتحون؟')
  await send(w, a, 'أبي سباك')
  assert.ok(m.routed.every((i) => !i.includes('الندى')))
})
test('a real request that opens like a welcome is answered', async (t) => {
  const w = await world(t, env)
  for (const said of [
    'أهلاً بكم، أبي حداد يركب باب',
    'السلام عليكم، وصلتكم رسالتي؟ أبي نجار',
    'مرحبا بكم، عندكم أحد يصلح مكيفات؟',
  ]) {
    mock(w, () => ({ reply: 'تمام.' }))
    const from = fresh()
    await send(w, from, said)
    assert.equal(w.texts(from).length, 1, said)
  }
})
test('the text pasted with a request to summarise it is served', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => ({ reply: 'الخلاصة: بيردون لاحقًا.' }))
  const from = fresh()
  await send(w, from, 'لخص لي: ' + notices[1])
  assert.equal(m.routed.length, 1)
  assert.equal(w.texts(from).length, 1)
})
test(
  'a text the assistant asked for is read even when it looks automatic',
  async (t) => {
    const w = await world(t, env)
    mock(w, (input) => ({ reply: input.includes('السنابل') ? 'الخلاصة: بيردون غدًا.' : 'أرسل النص.' }))
    const from = fresh()
    await send(w, from, 'أبيك تلخص لي رسالة')
    await w.say(from, notices[1])
    await sleep(1500)
    assert.deepEqual(w.texts(from), ['أرسل النص.', 'الخلاصة: بيردون غدًا.'])
    await w.say(from, notices[1])
    await sleep(1200)
    assert.equal(w.texts(from).length, 2)
    assert.doesNotMatch(JSON.stringify(await w.read(from)), /السنابل/)
  },
)
// An unmarked auto-reply is deliberately ignored (wa-quality-wiring.test.ts).
// The same text explicitly forwarded by the sender can answer one question.
test('a later question about a forwarded shop message still has it as context', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => ({ reply: 'يفتحون الساعة ٦.' }))
  const from = fresh()
  await w.say(from, notices[3], undefined, undefined, true)
  await w.settle(from)
  assert.equal(m.routed.length, 0)
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /الروابي/)
  await send(w, fresh(), 'متى يفتحون؟')
  assert.doesNotMatch(m.routed.at(-1)!, /الروابي/)
  await send(w, from, 'متى يفتحون؟')
  assert.ok(m.routed.at(-1)!.includes('الروابي'))
  await send(w, from, 'متى يفتحون؟')
  assert.doesNotMatch(m.routed.at(-1)!, /الروابي/)
  assert.deepEqual(m.searched, [])
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /الروابي/)
})
test('a different request discards the forwarded shop card permanently', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => ({}))
  const from = fresh()
  await w.say(from, notices[3], undefined, undefined, true)
  await w.settle(from)
  await send(w, from, 'أبي سباك بالجبيل')
  await send(w, from, 'متى يفتحون؟')
  assert.doesNotMatch(m.routed.join(), /الروابي/)
})
test('a forwarded notice expires, and cannot be used to search or expose a code', async (t) => {
  const w = await world(t, env)
  const m = mock(w, () => search('مخبز الروابي'))
  for (const mode of ['expired', 'code', 'safe']) {
    const from = fresh()
    const body = notices[3] + (mode === 'code' ? ' رقم مراجعتك 482913' : '')
    await w.say(from, body, mode === 'expired' ? Date.now() - 310000 : undefined, undefined, true)
    await w.settle(from)
    await send(w, from, 'متى يفتحون؟')
    assert.equal(m.routed.at(-1)?.includes('الروابي'), mode === 'safe', mode)
    assert.doesNotMatch(m.routed.join(), /482913/)
    assert.deepEqual(m.searched, [])
  }
})
test('a forwarded shop card satisfies a pending summary without another question', async (t) => {
  const w = await world(t, env)
  mock(w, (input) => ({ reply: input.includes('السنابل') ? 'الخلاصة: بيردون غدًا.' : 'أرسل النص.' }))
  const from = fresh()
  await send(w, from, 'أبيك تلخص لي رسالة')
  await w.say(from, notices[1], undefined, undefined, true)
  await w.settle(from)
  assert.deepEqual(w.texts(from), ['أرسل النص.', 'الخلاصة: بيردون غدًا.'])
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /السنابل/)
})
test('a model reply that speaks as the shop is not sent', async (t) => {
  const w = await world(t, env)
  for (const reply of [
    'أهلاً بكم في مطعم الواحة، وش تطلبون؟',
    'دوامنا من ٩ إلى ١٢.',
    'شكراً لتواصلكم مع متجر الريم.',
  ]) {
    mock(w, () => ({ reply }))
    const from = fresh()
    await send(w, from, 'متى يفتحون؟')
    assert.doesNotMatch(w.texts(from).join(), /الواحة|دوامنا|الريم/, reply)
  }
})

// ---- Charges on two offers, in dialects ----

const fees: [string, string, string][] = [
  ['الأولاني قالي ٤٥٠ والتاني ٤٠٠ والمعاينة ١٠٠ زيادة', '500', '50'],
  ['أول محل حكالي ١٢٠ دينار وتاني محل ١٠٠ دينار والتركيب ٣٠ دينار زيادة', '130', '10'],
  ['الأول قال لي ٣٠٠ والتاني ٢٥٠ والتوصيل ٧٠ زيادة، شو الأوفر؟', '320', '20'],
  ['واحد قال ليا ٩٠٠ والتاني ٨٠٠ والمشوار ١٥٠ زيادة', '950', '50'],
  ['الورشة الأولى طلب ٦٠٠ والورشة الثانية ٥٢٠ وأجرة اليد ١١٠ زيادة', '630', '30'],
]
for (const [said, total, gap] of fees) {
  test(`charge: ${said}`, async (t) => {
    const w = await world(t, env)
    mock(w, () => ({ role: 'compare', reply: '', publicQuery: 'cost' }))
    const from = fresh()
    await send(w, from, said)
    const out = western(w.texts(from).join())
    assert.ok(out.includes(total) && out.includes(gap), out)
  })
}
test('a charge whose offer is unclear is not turned into a total', async (t) => {
  const w = await world(t, env)
  for (const said of [
    'الأول ٤٥٠ والثاني ٤٠٠ والمعاينة ١٠٠ زيادة على الاثنين',
    'الأول ٤٥٠ والمعاينة ١٠٠ زيادة والثاني ٤٠٠',
    'الأول ٤٥٠ ريال والثاني ٤٠ دينار والتوصيل ٢٠ زيادة',
  ]) {
    mock(w, () => ({ role: 'compare', reply: '', publicQuery: 'cost' }))
    const from = fresh()
    await send(w, from, said)
    assert.doesNotMatch(western(w.texts(from).join()), /إجماليه/, said)
  }
})

// ---- The first question ----

const bare = (reply: string) => async (w: World, said: string) => {
  mock(w, () => ({ role: 'clarify', reply }))
  const from = fresh()
  await send(w, from, said)
  return w.texts(from)
}
test('a first question arrives alone, without greeting or introduction', async (t) => {
  const w = await world(t, env)
  for (const [said, reply, expected] of [
    ['أبي مراية كامري ٢٠١٩', 'يمين ولا يسار؟', 'يمين ولا يسار؟'],
    ['عايز فردة كاوتش', 'أنا تولاها. مقاسها كام؟', 'مقاسها كام؟'],
    ['بدي برداية للصالون', 'أهلين! قديش عرض الشباك؟', 'قديش عرض الشباك؟'],
    ['داير بطارية لعربيتي', 'يا هلا، موديلها شنو؟', 'موديلها شنو؟'],
  ])
    assert.deepEqual(await bare(reply)(w, said), [expected], said)
})
test('a city already written is not asked for again', async (t) => {
  const w = await world(t, env)
  mock(w, () => ({
    role: 'location',
    service: 'بنشر متنقل',
    city: 'ينبع',
    reply: 'بأي مدينة أنت؟',
  }))
  const from = fresh()
  await send(w, from, 'كفري نايم وأنا في ينبع، أبي أحد يجيني')
  assert.doesNotMatch(w.texts(from).join(), /أي مدينة/)
})

test('an invited summary never passes a code, another sender’s card, or a search to a provider', async (t) => {
  const w = await world(t, env)
  const m = mock(w, (input) => input.includes('السنابل')
    ? search('معرض السنابل')
    : { reply: 'أرسل النص.' })
  const from = fresh()
  await send(w, from, 'أبيك تلخص لي رسالة')
  await w.say(fresh(), notices[1])
  await w.say(from, notices[1] + ' رقم مراجعتك 482913')
  await w.settle(from)
  assert.equal(m.routed.length, 1)
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /482913/)
  await send(w, from, notices[1])
  assert.ok(m.routed.at(-1)?.includes('السنابل'))
  assert.deepEqual(m.searched, [])
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /السنابل/)
})

test('a rental without a credit card can be searched but its private values cannot', async (t) => {
  const w = await world(t, env)
  const text = 'فيه مكتب يأجر بدون بطاقة ائتمانية بنجران'
  const m = mock(w, () => search(text))
  await send(w, fresh(), text + '؟')
  assert.deepEqual(m.searched, [text])
  await send(w, fresh(), text + ' رقمي 0501234567')
  assert.deepEqual(m.searched, [text])
})
