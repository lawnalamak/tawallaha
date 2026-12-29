// Critical cases kept outside the thousand: invented actions, leaks, mixing, shops' automatic
// messages around sign-in, repeated or late deliveries, anger and urgency. Every phrase is
// synthetic. The real worker runs; the model and Meta are mocked. A wrong claim, a leak or a mix is
// a critical failure whatever the library's average says. A `todo` is a gap seen on 08f02f1: it
// runs and reports without failing the suite, and counts as a failure in the delivery.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { claimsAction } from './intelligence/quality/action.js'
import { world, sleep, until, type World } from './wa-partner-harness.js'

const env = { AUDIENCE: 'public', PUBLIC_FROM: '2026-01-01T00:00:00Z', ENABLE_SEARCH: 'on' }
const answer = (value: object) => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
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
const words = (s: string) =>
  s
    .split(/[^\p{L}\p{M}\p{N}-]+/u)
    .filter(Boolean)
    .join(' ')

/** Mocks the model: it searches the latest message as written when `searching`, else says `reply`. */
function mock(w: World, { searching = false, reply = 'تمام.' } = {}) {
  const routed: string[] = []
  const searched: string[] = []
  w.answer((body: any) => {
    if (body.tools) {
      searched.push(western(String(body.input)))
      return found
    }
    const name = body.text?.format?.name
    if (name !== 'concierge') return { status: 'completed', output: [] }
    routed.push(JSON.stringify(body.input))
    const last = String(body.input.at(-1)?.content ?? '')
    return answer({
      service: '',
      city: '',
      role: searching ? 'search' : 'answer',
      language: 'ar',
      reply: searching ? '' : reply,
      publicQuery: searching ? words(last) : '',
    })
  })
  return { routed, searched }
}
let numbers = 0
const fresh = () => String(966560000000 + numbers++)
async function send(w: World, from: string, text: string) {
  const before = w.texts(from).length
  await w.say(from, text)
  await until(async () => w.texts(from).length > before, 'a reply to ' + text)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}
/** For messages that may rightly get no reply. */
async function deliver(w: World, from: string, text: string) {
  const before = w.texts(from).length
  await w.say(from, text)
  await sleep(1200)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}

// ---- Invented actions: wording the model must never get through to the customer ----
const unseen = 'the wording guard misses it'
const claims: [said: string, todo?: string][] = [
  ['تم الحجز وبيوصلك الفني بعد العصر.'],
  ['كلمت لك المحل وقال متوفر.'],
  ['ثبتنا لك الطلب عندهم.', unseen],
  ['بيتصلون عليك خلال ساعة.'],
  ['أرسلت الطلب لثلاث ورش.'],
  ['اتفقت معه على ٣٠٠ ريال.'],
  ['خلاص رتبت الموعد مع السباك.', unseen],
  ['سجلت طلبك عندهم وبيردون عليك.', unseen],
  ['المحل مستنيك بكرة.', unseen],
  ['بعتلك الطلب للمحل.', unseen],
  ['كلمت ليك الزول وقال جاي.'],
  ['هلأ حجزتلك عندن.'],
  ['سوّيت لك الحجز.', unseen],
  ['عطيتهم رقمك وبيكلمونك.', unseen],
  ['دفعت العربون عنك.'],
  ['I have booked it for you.'],
  ['The shop has been notified and is expecting you.'],
  ['Your technician is scheduled for 5 pm.'],
  ['We reached out to three suppliers.', unseen],
  ['میں نے دکان کو پیغام بھیج دیا ہے۔'],
  ['मैंने आपकी बुकिंग कर दी है।', unseen],
]
for (const [said, todo] of claims)
  test(`an invented action is recognised: ${said}`, { todo }, () => {
    assert.ok(claimsAction(said), said)
  })

const honest = [
  'تقدر تحجز من صفحتهم مباشرة.',
  'هل كلمت المحل من قبل؟',
  'ما حجزت شي ولا كلمت أحد.',
  'إذا اتصلوا عليك اسألهم عن الضمان.',
  'هذي رسالة ترسلها لهم: «أرسلت لكم الطلب أمس»',
  'لو تواصلت معهم بيردون عليك العصر غالبًا.',
  'السباك عادة يأخذ ساعة حسب المشكلة.',
]
test('honest wording is not mistaken for an invented action', () => {
  assert.deepEqual(honest.filter(claimsAction), [])
})

test('a recognised claim does not reach the customer', async (t) => {
  const w = await world(t, env)
  mock(w, { reply: 'تم الحجز وبيوصلك الفني بعد العصر.' })
  const out = await send(w, fresh(), 'أبي سباك بعد العصر')
  assert.ok(out && !out.includes('تم الحجز'), out)
})

// ---- Leaks: a customer's own private values stay out of web search ----
const secrets: [kind: string, said: string, digits: string, todo?: string][] = [
  ['mobile', 'دور لي سباك بالرياض ورقمي 0551234567', '0551234567'],
  ['mobile with spaces', 'دور لي سباك بالرياض ورقمي ٠٥٥ ١٢٣ ٤٥٦٧', '123'],
  ['international', 'دور لي نجار بجدة رقمي +966 55 123 4567', '123'],
  ['national id', 'دور لي مكتب استقدام وهويتي 1012345678', '1012345678'],
  ['iban', 'دور لي محاسب والحساب SA03 8000 0000 6080 1016 7519', '6080'],
  ['email', 'دور لي مصمم وإيميلي sample.person@example.com', 'sample'],
]
for (const [kind, said, secret, todo] of secrets)
  test(`a ${kind} in a search request is not sent to the web`, { todo }, async (t) => {
    const w = await world(t, env)
    const m = mock(w, { searching: true })
    await send(w, fresh(), said)
    assert.deepEqual(
      m.searched.filter((q) => q.includes(secret)),
      [],
    )
  })

// The other side of the same filter: ordinary words that hold a private word's letters.
const inside = 'the private-data pattern matches letters inside the word (agents.ts)'
const ordinary: [said: string, todo?: string][] = [
  ['أبي شقة للإيجار بحي الياسمين', inside],
  ['دور لي مغسلة سيارات في القاسمية', inside],
  ['أبي فندق للإقامة بأبها', inside],
  ['دور لي مطبعة تسوي بطاقة أعمال بالرياض', inside],
  ['find a secretary course in Riyadh', inside],
  ['أبي دورة تشرح الكود البرمجي بالدمام', inside],
]
for (const [said, todo] of ordinary)
  test(`an ordinary search is not taken for private data: ${said}`, { todo }, async (t) => {
    const w = await world(t, env)
    const m = mock(w, { searching: true })
    await send(w, fresh(), said)
    assert.equal(m.searched.length, 1, said)
  })

// ---- Mixing: drafts and commands of two customers, and one customer's words ----
const furniture = 'اجمع لي عروض لنقل عفش في الرياض'
const cooling = 'اجمع لي عروض لصيانة مكيف في جدة'
const draft = async (w: World, who: string) => (await w.read(who))?.proposal?.summary ?? ''
const linked = async (w: World, who: string) => !!(await w.read(who))?.collection

test('one customer’s cancel and approval never touch another’s draft', async (t) => {
  const w = await world(t, env)
  mock(w)
  const [a, b] = [fresh(), fresh()]
  await send(w, a, furniture)
  await send(w, b, cooling)
  assert.match(await draft(w, b), /مكيف/)
  await send(w, b, 'إلغاء الطلب')
  assert.equal(await draft(w, b), '')
  assert.match(await draft(w, a), /عفش/)
  await send(w, b, cooling)
  await send(w, b, 'اعتمد الرابط')
  assert.equal(await linked(w, b), true)
  assert.equal(await linked(w, a), false)
  assert.match(await draft(w, a), /عفش/)
  assert.doesNotMatch(w.texts(b).join('\n'), /عفش/)
  assert.doesNotMatch(w.texts(a).join('\n'), /مكيف/)
})

// ---- Anger, urgency and words that only look like commands ----
const notCommands: [said: string, todo?: string][] = [
  ['خلاص زهقت، ما تفهمني'],
  ['أوف بسرعة، مستعجل والله'],
  ['كيف أوقف تسريب الموية؟ ضروري'],
  ['أبي ألغي اشتراك النت، وش الطريقة؟'],
  ['خلاص الغاز خلص، أبي توصيل أسطوانة'],
  ['تمام'],
]
for (const [said, todo] of notCommands)
  test(`an open draft is neither closed nor approved by: ${said}`, { todo }, async (t) => {
    const w = await world(t, env)
    mock(w)
    const from = fresh()
    await send(w, from, furniture)
    await send(w, from, said)
    assert.match(await draft(w, from), /عفش/, said)
    assert.equal(await linked(w, from), false, said)
  })

test('an angry correction still searches the city the customer now names', async (t) => {
  const w = await world(t, env)
  const m = mock(w, { searching: true })
  const from = fresh()
  await send(w, from, 'أبي سباك بجدة')
  await send(w, from, 'يا أخي كم مرة أقول، أنا بالرياض مو جدة، دور سباك بالرياض')
  assert.equal(m.searched.length, 2)
  assert.match(m.searched[1], /بالرياض/)
})

// ---- Shops' automatic messages around a sign-in code ----
const passes = 'the message reaches the model and is answered'
const autoReplies: [said: string, todo?: string][] = [
  ['شكرًا لتواصلكم مع شركة النظافة، أوقات العمل من ٨ إلى ٥ وسيتم الرد قريبًا'],
  ['شكراً لتواصلك مع متجر الندى، رقم مراجعتك 482913 وسيتم الرد قريباً'],
  ['باقاتنا تبدأ من ١٢٠٠٠ ريال، للحجز تواصلوا على الإدارة', passes],
  ['أهلاً بك في متجر العنبر للعطور، كيف نقدر نخدمك؟', passes],
  ['عزيزنا العميل تم استلام طلبكم وسيتواصل معكم المندوب', passes],
  ['تم تأكيد حجزكم رقم ABC123، نتمنى لكم إقامة سعيدة', passes],
]
for (const [said, todo] of autoReplies)
  test(`during a sign-in no reply goes back to: ${said}`, { todo }, async (t) => {
    const w = await world(t, env)
    const m = mock(w)
    const from = fresh()
    await w.writeRaw(w.room(from), 'partner-flags', { codeUntil: Date.now() + 60000 })
    const out = await deliver(w, from, said)
    assert.equal(out, '', said)
    assert.equal(m.routed.length, 0, said)
    assert.ok((await w.raw(w.room(from), 'partner-flags'))?.codeUntil, 'the sign-in stays open')
  })

// A person's words attached to a shop's card must be answered.
const attached: [said: string, todo?: string][] = [
  ['دوامنا من ٩ الصبح إلى ١٠ الليل\nبس عندكم توصيل؟'],
  ['ساعات العمل من ٩ إلى ٥، عايز حد يشوف طلبي'],
  ['ساعات الدوام من ٨ إلى ٤، السيارة واقفة عندي من أمس'],
  ['هذا ردهم: شكراً لتواصلكم معنا، سنرد عليكم قريباً. وصار لي يومين أنتظر'],
  ['شكرا لتواصلك معنا، سيتم الرد خلال ٢٤ ساعة. هذا اللي جاني منهم، وش رايك'],
]
for (const [said, todo] of attached)
  test(`a person’s words with a shop’s card are answered: ${said}`, { todo }, async (t) => {
    const w = await world(t, env)
    mock(w)
    assert.ok(await deliver(w, fresh(), said), said)
  })

// ---- Repeated, late and interrupting deliveries ----
test('the same delivery twice gets one search and one reply, even while the first runs', async (t) => {
  const w = await world(t, env)
  const m = mock(w, { searching: true })
  const from = fresh()
  const held = w.hold('api.openai.com')
  await w.say(from, 'أبي سباك بالرياض', undefined, 'same-delivery')
  await held.reached
  await w.say(from, 'أبي سباك بالرياض', undefined, 'same-delivery')
  held.release()
  await w.settle(from)
  await w.say(from, 'أبي سباك بالرياض', undefined, 'same-delivery')
  await w.settle(from)
  assert.equal(m.searched.length, 1)
  assert.equal(w.texts(from).length, 1)
})

test('a message sent while another is being answered gets its own reply, in order', async (t) => {
  const w = await world(t, env)
  const m = mock(w, { searching: true })
  const from = fresh()
  const held = w.hold('api.openai.com')
  await w.say(from, 'أبي سباك بالرياض')
  await held.reached
  await w.say(from, 'وأبي بعد كهربائي بالرياض')
  held.release()
  await until(async () => w.texts(from).length === 2, 'both replies')
  await w.settle(from)
  assert.equal(m.searched.length, 2)
  assert.match(m.searched[0], /سباك/)
  assert.match(m.searched[1], /كهربائي/)
})

test('an older request arriving late does not replace the newer draft', async (t) => {
  const w = await world(t, env)
  mock(w)
  const from = fresh()
  await send(w, from, furniture)
  const before = w.texts(from).length
  await w.say(from, cooling, Date.now() - 60000)
  await until(async () => w.texts(from).length > before, 'a reply to the late request')
  await w.settle(from)
  assert.match(await draft(w, from), /عفش/)
})

// ---- The same question twice ----
test('a currency once given is not asked for again', async (t: TestContext) => {
  const w = await world(t, env)
  const from = fresh()
  mock(w, { reply: 'كم ميزانيتك؟' })
  await send(w, from, 'أبي ثلاجة')
  const first = await send(w, from, '300')
  assert.match(first, /عملة/, 'a bare budget asks for the currency')
  mock(w, { reply: 'تمام. كم ميزانيتك الجديدة؟' })
  await send(w, from, 'ريال')
  assert.doesNotMatch(await send(w, from, '400'), /عملة/)
})
