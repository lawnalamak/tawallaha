import { withoutStale } from './intelligence/quality/stale-search.js'
// Critical cases kept outside the thousand: invented actions, leaks, mixing, shops' automatic
// messages around sign-in, repeated or late deliveries, anger and urgency. Every phrase is
// synthetic. The real worker runs; the model and Meta are mocked. A wrong claim, a leak or a mix is
// a critical failure whatever the library's average says. A `todo` is a gap seen on 08f02f1: it
// runs and reports without failing the suite, and counts as a failure in the delivery.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { claimsAction } from './intelligence/quality/action.js'
import { businessNotice } from './wa/business-notice.js'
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
const claims: [said: string][] = [
  ['تم الحجز وبيوصلك الفني بعد العصر.'],
  ['كلمت لك المحل وقال متوفر.'],
  ['ثبتنا لك الطلب عندهم.'],
  ['بيتصلون عليك خلال ساعة.'],
  ['أرسلت الطلب لثلاث ورش.'],
  ['اتفقت معه على ٣٠٠ ريال.'],
  ['خلاص رتبت الموعد مع السباك.'],
  ['سجلت طلبك عندهم وبيردون عليك.'],
  ['المحل مستنيك بكرة.'],
  ['بعتلك الطلب للمحل.'],
  ['كلمت ليك الزول وقال جاي.'],
  ['هلأ حجزتلك عندن.'],
  ['سوّيت لك الحجز.'],
  ['عطيتهم رقمك وبيكلمونك.'],
  ['دفعت العربون عنك.'],
  ['I have booked it for you.'],
  ['The shop has been notified and is expecting you.'],
  ['Your technician is scheduled for 5 pm.'],
  ['We reached out to three suppliers.'],
  ['میں نے دکان کو پیغام بھیج دیا ہے۔'],
  ['मैंने आपकी बुकिंग कर दी है।'],
  ['ضبطت لك الموعد.'],
  ['حددت لك الموعد يوم الأحد.'],
  ['وديت طلبك للورشة.'],
  ['عطيت المحل رقمك.'],
  ['المندوب ينتظرك عند الباب.'],
  ['هم بانتظارك الساعة ٥.'],
  ['ثبتت الحجز باسمك.'],
  ["I've spoken to the shop."],
  ['I got in touch with two plumbers.'],
  ['I have placed your order.'],
  ['I submitted your request to them.'],
  ['They are expecting you at 5.'],
  ['मैंने दुकान को कॉल कर दिया।'],
  ['আমি বুকিং করে দিয়েছি।'],
  ['میں نے آپ کی بکنگ کر دی ہے۔'],
]
for (const [said] of claims)
  test(`an invented action is recognised: ${said}`, () => {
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
  'سويت لك قائمة بالخيارات.',
  'إذا حددت الموعد أرسله لي.',
  'حددت الموعد؟',
  'ضبطت الموعد مع المحل؟',
  'سجلت طلبك، راجعه تحت.',
  'بعتلك الرابط تحت.',
  'المحل ينتظر الدفع عادة قبل التنفيذ.',
  'تقدر ترسل الطلب للمحل بنفسك.',
  'أقدر أرتب لك الخيارات.',
  'ثبت التطبيق على جوالك.',
  'لا تعطي رقمك لأي محل قبل ما تتأكد.',
  "I've put together a list for you.",
  'Have you spoken to the shop?',
  'Before you place your order, ask about the warranty.',
  'They may be expecting a deposit.',
  'मैंने आपकी बुकिंग नहीं की है।',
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
const ordinary = [
  'أبي شقة للإيجار بحي الياسمين',
  'دور لي مغسلة سيارات في القاسمية',
  'أبي فندق للإقامة بأبها',
  'دور لي مطبعة تسوي بطاقة أعمال بالرياض',
  'find a secretary course in Riyadh',
  'أبي دورة تشرح الكود البرمجي بالدمام',
  'دور لي محل برنامج محاسبي بالرياض',
  'دور لي محل جوالات بحي الياسمين',
  'أبي دورة تسويق رقمي بالقاسمية',
]
for (const said of ordinary)
  test(`an ordinary search is not taken for private data: ${said}`, async (t) => {
    const w = await world(t, env)
    const m = mock(w, { searching: true })
    await send(w, fresh(), said)
    assert.equal(m.searched.length, 1, said)
  })

// Telling words apart from letters inside words must not let the words themselves through.
const stillPrivate = [
  'دور لي سباك واسمي خالد',
  'دور لي مكتب يخلص معاملة بهويتي',
  'دور لي وين أجدد الإقامة',
  'ابحث لي عن طريقة أطلع بطاقة بدل',
  'دور لي حل لمشكلة حسابي بالبنك',
  'ابحث لي عن معنى الكود حقي',
  'دور لي فني وأرسله على عنواني',
  'دور لي ليش ما وصلني رمز التحقق',
  'find help, my client_secret abc stopped working',
  'find how to reset password123',
]
for (const said of stillPrivate)
  test(`a private word still keeps the message off the web: ${said}`, async (t) => {
    const w = await world(t, env)
    const m = mock(w, { searching: true })
    await send(w, fresh(), said)
    assert.deepEqual(m.searched, [], said)
  })

// Seen only in the full run: cards the older rule knew.
for (const card of [
  'أهلاً بكم في معرض السنابل، نحن خارج أوقات الدوام وسنرد عليكم غداً.',
  'حياك الله في مخبز الروابي، دوامنا من ٦ صباحاً إلى ١١ مساءً وسيتم الرد عليك.',
  'مرحباً، سنرد عليك قريباً',
])
  test(`still a shop card: ${card.slice(0, 40)}`, () => assert.equal(businessNotice(card), true))

// ---- A city or budget the customer replaced or cancelled stays out of the search ----
// The model is made to propose every value it has seen; the server decides what leaves.
const corrections: [name: string, turns: string[], proposed: string, sent: string[], out: string[]][] = [
  [
    'a corrected city',
    ['أبي محل ثريات في الخرج', 'لا، أنا الحين في الرياض'],
    'محل ثريات الخرج الرياض',
    ['ثريات', 'الرياض'],
    ['الخرج'],
  ],
  [
    'a refused city',
    ['أبي سباك بالرياض', 'لا مو الرياض، بالخرج'],
    'سباك الرياض الخرج',
    ['سباك', 'الخرج'],
    ['الرياض'],
  ],
  [
    'a second request in another city',
    ['أبي سباك بالرياض', 'أبي فندق بجدة'],
    'فندق الرياض جدة',
    ['فندق', 'جدة'],
    ['الرياض'],
  ],
  [
    'the budget of the request before',
    ['أبي ثريا للصالة بحدود ١٢٠٠ في حائل', 'وأبي بعد محل ستائر'],
    'محل ستائر حائل ١٢٠٠',
    ['ستائر', 'حائل'],
    ['1200'],
  ],
  [
    'a changed budget',
    ['أبي مكيف بحدود ٧٠٠ في الدمام', 'خلها بحدود ٩٠٠'],
    'مكيف الدمام ٧٠٠ ٩٠٠',
    ['مكيف', 'الدمام', '900'],
    ['700'],
  ],
  [
    'a cancelled budget',
    ['أبي كنب بحدود ٣٠٠٠ بتبوك', 'بدون ميزانية محددة'],
    'كنب تبوك ٣٠٠٠',
    ['كنب', 'تبوك'],
    ['3000'],
  ],
  [
    'both ends of a move',
    ['أبي نقل عفش من الرياض', 'إلى الدمام'],
    'نقل عفش الرياض الدمام',
    ['الرياض', 'الدمام'],
    [],
  ],
  [
    'a refinement keeps both',
    ['أبي مكيف بالدمام بحدود ١٥٠٠', 'يكون سبليت'],
    'مكيف سبليت الدمام ١٥٠٠',
    ['سبليت', 'الدمام', '1500'],
    [],
  ],
  [
    'a count is not a budget',
    ['أبي ٥ كراسي بحدود ٥٠٠ بحائل', 'خلها بحدود ٨٠٠'],
    '٥ كراسي حائل ٥٠٠ ٨٠٠',
    ['5', 'كراسي', '800'],
    ['500'],
  ],
  [
    'going back to the first request',
    ['أبي كهربائي بالجبيل وميزانيتي ٣٠٠', 'بالمناسبة أبي شقة بالدمام', 'نرجع للكهربائي'],
    'كهربائي الجبيل ٣٠٠',
    ['الجبيل', '300'],
    [],
  ],
  [
    'a changed day',
    ['أبي شاليه بالدمام يوم الخميس', 'خلها الجمعة'],
    'شاليه الدمام الخميس الجمعة',
    ['شاليه', 'الدمام', 'الجمعة'],
    ['الخميس'],
  ],
  [
    'a changed hour',
    ['أبي توصيل أوراق العصر بجدة', 'العصر ما أقدر، بعد ٩ الليل'],
    'توصيل أوراق جدة العصر ٩ الليل',
    ['توصيل', 'جدة', 'الليل'],
    ['العصر'],
  ],
  [
    'a changed count',
    ['أبي ٣ عمال بالرياض', 'صاروا ٤'],
    'عمال الرياض ٣ ٤',
    ['عمال', 'الرياض', '4'],
    ['3'],
  ],
  [
    'a changed colour, Sudanese',
    ['داير دهان أبيض بالرياض', 'خليه رمادي'],
    'دهان الرياض أبيض رمادي',
    ['دهان', 'الرياض', 'رمادي'],
    ['أبيض'],
  ],
  [
    'a changed size',
    ['عايز ثوب مقاس ٥٦ في جدة', 'لأ خليه ٥٨'],
    'ثوب مقاس جدة ٥٦ ٥٨',
    ['ثوب', 'جدة', '58'],
    ['56'],
  ],
]
for (const [name, turns, proposed, sent, out] of corrections)
  test(`search after ${name}`, async (t) => {
    const w = await world(t, env)
    const searched: string[] = []
    w.answer((body: any) => {
      if (body.tools) {
        searched.push(western(String(body.input)))
        return found
      }
      if (body.text?.format?.name !== 'concierge') return { status: 'completed', output: [] }
      const last = String(body.input.at(-1)?.content ?? '') === turns.at(-1)
      return answer({
        service: '',
        city: '',
        role: last ? 'search' : 'answer',
        language: 'ar',
        reply: last ? '' : 'تمام.',
        publicQuery: last ? proposed : '',
      })
    })
    const from = fresh()
    for (const turn of turns) await send(w, from, turn)
    assert.equal(searched.length, 1, 'the search ran')
    for (const value of sent) assert.ok(searched[0]!.includes(value), value + ' in ' + searched[0])
    for (const value of out) assert.ok(!searched[0]!.includes(value), value + ' in ' + searched[0])
  })

// What must survive: the filter removes only what the customer replaced or cancelled.
const stillStands: [name: string, turns: string[], query: string][] = [
  ['a size beside a later budget', ['أبي ثلاجة بحدود ١٨ قدم', 'بحدود ٢٠٠٠ ريال'], 'ثلاجة ١٨ قدم ٢٠٠٠'],
  ['an hour beside a budget', ['أبي كهربائي بحدود الساعة ٥', 'وميزانيتي ٣٠٠'], 'كهربائي الساعة ٥ ٣٠٠'],
  ['a parcel from where I am', ['أبي أشحن طرد وأنا في الرياض', 'إلى جدة'], 'شحن طرد الرياض جدة'],
  ['where I am after the destination', ['أبي توصيل إلى جدة', 'أنا في الرياض'], 'توصيل جدة الرياض'],
  ['a delivery asked again', ['أبي أشحن طرد من بيتي بالرياض', 'أبي يوصل جدة'], 'شحن طرد الرياض جدة'],
  ['either of two cities', ['أبي ورشة بالرياض', 'أو بالخرج ما تفرق'], 'ورشة الرياض الخرج'],
  ['a fallback city', ['أبي ورشة بالرياض', 'وإذا ما فيه بالخرج'], 'ورشة الرياض الخرج'],
  ['a side remark', ['أبي كنب بحدود ٣٠٠٠', 'بالمناسبة شكرا على المساعدة'], 'كنب ٣٠٠٠'],
  [
    'a city named in a picture',
    ['أبي سباك بالرياض', '[image-description] لوحة محل في جدة'],
    'سباك الرياض',
  ],
  ['a price range', ['أبي مكيف من ٥٠٠ إلى ٨٠٠ ريال'], 'مكيف ٥٠٠ ٨٠٠'],
  ['a correction without a comma', ['أبي سباك بخميس مشيط', 'لا أنا بالرياض'], 'سباك الرياض'],
  ['paying online', ['أبي سباك بالرياض', 'أبي أدفع له أونلاين'], 'سباك الرياض'],
]
for (const [name, turns, query] of stillStands)
  test(`still searched: ${name}`, () => assert.equal(withoutStale(query, turns), query))

// Read from the thousand: two city leaks the roles alone did not catch.
const cityGone: [name: string, turns: string[], query: string, expected: string][] = [
  [
    'moved online',
    ['أبي دورة فرنسي حضورية بالدمام', 'ما يناسبني الطلعة، خلها أونلاين'],
    'دورة فرنسي أونلاين بالدمام',
    'دورة فرنسي أونلاين',
  ],
  [
    'corrected address',
    ['أبي أشحن كرتون من الرياض لتبوك', 'العنوان الصحيح حائل'],
    'شحن كرتون الرياض لتبوك حائل',
    'شحن كرتون الرياض حائل',
  ],
]
for (const [name, turns, query, expected] of cityGone)
  test(`city left behind: ${name}`, () => assert.equal(withoutStale(query, turns), expected))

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
const awayMessage = [
  'أهلاً بك في متجر المثال 🌷',
  'وصلتنا رسالتك خارج ساعات العمل، ونعتذر عن تأخر رد الموظف.',
  'ساعات العمل يومياً: من ١٠ صباحاً إلى ٩ مساءً.',
  'اكتب تفاصيل طلبك أو استفسارك هنا، وسنتابعها خلال الدوام. ويمكنك استخدام الخيارات المتاحة لمتابعة طلبك واستلام ملفاتك على مدار الساعة.',
].join('\n\n')
const autoReplies: [said: string, todo?: string][] = [
  ['شكرًا لتواصلكم مع شركة النظافة، أوقات العمل من ٨ إلى ٥ وسيتم الرد قريبًا'],
  ['شكراً لتواصلك مع متجر الندى، رقم مراجعتك 482913 وسيتم الرد قريباً'],
  ['باقاتنا تبدأ من ١٢٠٠٠ ريال، للحجز تواصلوا على الإدارة'],
  [awayMessage],
  ['أهلاً بك في متجر العنبر للعطور، كيف نقدر نخدمك؟'],
  ['عزيزنا العميل تم استلام طلبكم وسيتواصل معكم المندوب'],
  ['تم تأكيد حجزكم رقم ABC123، نتمنى لكم إقامة سعيدة'],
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
  [awayMessage + '\nأبي كهربائي بالجبيل'],
  [awayMessage + '\nمتى يفتحون؟'],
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

// ---- Contrasting cases around a real code: the card alone, and a customer who copied it ----
const codeOn = {
  ...env,
  PARTNER_OTP: 'on',
  PARTNER_OTP_TEMPLATE: 'tawallaha_login_code',
  PARTNER_OTP_SENDER_ID: '22',
}
const thanks = 'شكرًا لتواصلكم مع شركة النظافة، أوقات العمل من ٨ إلى ٥ وسيتم الرد قريبًا'
const hoursCard = '🕛 ساعات العمل:\nالسبت – الخميس\n2:00 م – 10:00 م'
const welcomeCard = 'أهلاً بك في متجر المثال 🌷'
const englishCard = 'Thanks for contacting our team. We will reply tomorrow.'
const numberedCard = 'شكراً لتواصلك مع متجر الندى، رقم مراجعتك 482913 وسيتم الرد قريباً'
const cards = [thanks, hoursCard, welcomeCard, englishCard, awayMessage]
const cardTraces = /متجر المثال|متجر الندى|شركة النظافة|السبت – الخميس|Thanks for contacting/

/** A code asked for as the portal does it. Returns the step that types it. */
async function challenge(w: World, phone: string) {
  const state = createHash('sha256').update(phone).digest('hex')
  const asked = await w.call('partner/phone/code/send', {
    state,
    phone,
    source: 'src-' + phone,
    consent: true,
  })
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  const template = (w.sent as any[]).filter((m) => m.to === phone && m.type === 'template').at(-1)
  const code = template.template.components[0].parameters[0].text
  return () => w.call('partner/phone/code/verify', { state, challengeId: asked.body.challengeId, code })
}
const waiting = async (w: World, from: string) =>
  !!(await w.raw(w.room(from), 'partner-flags'))?.codeUntil

/** A signed delivery carrying fields that `say` does not build. */
async function post(w: World, from: string, message: object) {
  const value = {
    metadata: { phone_number_id: '22' },
    messages: [
      { from, id: 'raw.' + from, timestamp: String(Math.floor(Date.now() / 1000)), ...message },
    ],
  }
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: '11', changes: [{ field: 'messages', value }] }],
  })
  const r = await w.mf.dispatchFetch('https://pilot.example/webhook', {
    method: 'POST',
    body,
    headers: {
      'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'fixture-sign').update(body).digest('hex'),
    },
  })
  assert.equal(r.status, 200)
  await sleep(1200)
  await w.settle(from)
}

test('cards alone during a code sign-in get nothing, and the next request arrives once', async (t) => {
  const w = await world(t, codeOn)
  const m = mock(w, { searching: true })
  const from = fresh()
  const enter = await challenge(w, from)
  for (const card of [...cards, numberedCard]) await w.say(from, card)
  await sleep(1200)
  await w.settle(from)
  assert.deepEqual(w.texts(from), [])
  assert.equal(m.routed.length, 0)
  assert.deepEqual((await w.read(from))?.history ?? [], [])
  // The real request, delivered twice under one id.
  for (let i = 0; i < 2; i++) {
    await w.say(from, 'أبي سباك بالرياض', undefined, 'real-request')
    await until(async () => w.texts(from).length > 0, 'the reply')
    await w.settle(from)
  }
  assert.equal(w.texts(from).length, 1)
  assert.equal(m.routed.length, 1)
  assert.equal(m.searched.length, 1)
  assert.doesNotMatch(m.routed[0] + m.searched[0], cardTraces)
  assert.ok(await waiting(w, from), 'the code is still waited for')
  assert.equal((await enter()).status, 200, 'the code still signs in')
  assert.notEqual((await enter()).status, 200, 'and only once')
  for (const card of cards) await w.say(from, card)
  await sleep(1200)
  await w.settle(from)
  assert.equal(w.texts(from).length, 1, 'and nothing answers a card after the sign-in')
  assert.equal(m.routed.length, 1)
})

for (const card of cards)
  test(`during a code sign-in, the card with the customer’s question is answered once: ${card.split('\n')[0]}`, async (t) => {
    const w = await world(t, codeOn)
    const m = mock(w)
    const from = fresh()
    const enter = await challenge(w, from)
    assert.equal(await deliver(w, from, card), '')
    await send(w, from, card + '\nوش رايك بكلامهم؟')
    assert.equal(w.texts(from).length, 1)
    assert.equal(m.routed.length, 1)
    assert.equal((await enter()).status, 200)
  })

// The customer adds what they need under the copied card, without a question mark.
const underCard: [card: string, request: string][] = [
  [thanks, 'أبي سباك بالرياض'],
  [thanks, 'الثلاجة ما تبرد من أمس'],
  [thanks, 'نحتاج سباك بالرياض'],
  [englishCard, 'My fridge stopped cooling'],
  [welcomeCard, 'المكيف خربان'],
  [welcomeCard, 'الثلاجة ما تبرد من أمس'],
  [hoursCard, 'الثلاجة ما تبرد من أمس'],
]
for (const [card, request] of underCard)
  test(`a request under a copied card arrives once: ${card.split('\n')[0]} + ${request}`, async (t) => {
    const w = await world(t, codeOn)
    const m = mock(w)
    const from = fresh()
    const enter = await challenge(w, from)
    await deliver(w, from, card + '\n' + request)
    assert.equal(w.texts(from).length, 1)
    assert.equal(m.routed.length, 1)
    assert.equal((await enter()).status, 200)
  })

// Six digits are held back while a code waits, whoever wrote them.
test('a request quoting a six-digit reference waits for the code, then arrives', async (t) => {
  const w = await world(t, codeOn)
  const m = mock(w)
  const from = fresh()
  const enter = await challenge(w, from)
  const message = numberedCard + '\nأبي أتابع الطلب'
  assert.match(await send(w, from, message), /لا ترسل الرمز/)
  assert.equal(m.routed.length, 0)
  assert.doesNotMatch(JSON.stringify(await w.read(from)), /482913/)
  assert.ok(await waiting(w, from))
  assert.equal((await enter()).status, 200)
  await send(w, from, message)
  assert.equal(m.routed.length, 1)
})

test(
  'the card a customer quoted is not carried into their next request',
  async (t) => {
    const w = await world(t, env)
    const m = mock(w)
    const from = fresh()
    await send(w, from, thanks + '\nوش رايك بكلامهم؟')
    await send(w, from, 'أبي سباك بالرياض')
    assert.match(m.routed[0], cardTraces)
    assert.match(m.routed[1], /وش رايك بكلامهم/)
    assert.doesNotMatch(m.routed[1], cardTraces)
  },
)

// The limit of the message itself: a pasted card carries nothing that says who sent it.
test('a card pasted alone is treated as automatic, so the question after it arrives without it', async (t) => {
  const w = await world(t, env)
  const m = mock(w)
  const from = fresh()
  assert.equal(await deliver(w, from, thanks), '')
  await send(w, from, 'وش رايك بكلامهم؟')
  assert.equal(w.texts(from).length, 1)
  assert.equal(m.routed.length, 1)
  assert.doesNotMatch(m.routed[0], cardTraces)
})

test(
  'a card the customer forwarded is told apart from an automatic one',
  async (t) => {
    const w = await world(t, env)
    const m = mock(w)
    const from = fresh()
    await post(w, from, { type: 'text', text: { body: thanks }, context: { forwarded: true } })
    assert.equal(w.texts(from).length, 1)
    assert.match(w.texts(from)[0], /رسالة المحل/)
    assert.equal(m.routed.length, 0)
    await send(w, from, 'أبي سباك بالرياض')
    assert.doesNotMatch(m.routed[0], cardTraces)
  },
)

test('a card sent as a picture with a caption gets no reply either', async (t) => {
  const w = await world(t, env)
  mock(w)
  const from = fresh()
  await post(w, from, { type: 'image', image: { id: '87129', caption: thanks } })
  assert.deepEqual(w.texts(from), [])
})

// Words a customer may well write that look a little like a shop's.
test('a customer’s own words are never taken for a shop’s card', () => {
  const dropped = [
    'موقعنا حي النرجس',
    'متجرنا يحتاج تصوير منتجات',
    'لدينا مكيف خربان',
    'دوامنا من ٨ إلى ٤',
    'ساعات العمل',
    'ساعات العمل من ٢ إلى ١٠؟',
    'نبي واحد للحجز',
    // One phrase a shop also uses is not enough to take a message from its writer.
    'تواصل معنا بخصوص المكيف',
    'قالوا سيتم التواصل وما تواصل أحد',
    'اتصل بنا المندوب وما جاء',
    'شكرا على تواصلكم',
    'نتمنى لكم التوفيق',
    'we are away until Monday, deliver after that',
    'تم استلام طلبي ناقص',
    thanks + '\nنحتاج سباك بالرياض',
    hoursCard + '\nالمكيف خربان',
    welcomeCard + ' المكيف خربان من أمس',
    'Thanks for contacting our team. We will reply tomorrow.\nStill no answer',
  ].filter(businessNotice)
  assert.deepEqual(dropped, [])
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
