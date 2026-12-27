// TA-06: a change reaches only the open request the customer's words point at. Mocked model only.
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createEngine } from './intelligence/core/engine.js'
import { evalContext } from './intelligence/evaluations/shared.js'
import { buildPrompt } from './intelligence/prompts/v1.js'
import type { Task, TaskOp } from './intelligence/contracts/index.js'
import { assist } from './wa/agents.js'

// One clock for both paths: 01:25 on the 27th in Riyadh, still the 26th in UTC.
const NOW = '2026-12-26T22:25:00Z'
mock.timers.enable({ apis: ['Date'], now: Date.parse(NOW) })

const message = (value: unknown) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  })
const route = (over: Record<string, string> = {}) => ({
  role: 'followup',
  language: 'ar',
  reply: 'تم التعديل.',
  publicQuery: '',
  service: '',
  city: '',
  ...over,
})
const output = (taskOps: TaskOp[], language: string) => ({
  language,
  dialect: null,
  intent: 'modify',
  goal: 'متابعة',
  extracted: {},
  missing: [],
  confidence: 0.9,
  taskOps,
  nextStep: 'reply',
  reply: 'تم التعديل.',
  actions: [],
  claims: [],
})

type Turn = { role: 'user' | 'assistant'; content: string }
// `value`: the refusal is about the amount, not about which request
type Options = { tasks?: Task[]; history?: Turn[]; language?: string; value?: boolean }

async function whatsapp(
  text: string,
  taskOps: TaskOp[],
  { tasks = arabic(), history = [], language = 'ar' }: Options = {},
  routeOver: Record<string, string> = {},
  flag = true,
) {
  let after: Task[] | undefined
  const quotes: string[] = []
  const r = route({ language, ...routeOver })
  // The legacy router's schema has the route fields only.
  const answer = flag ? { ...output(taskOps, language), reply: r.reply || 'تم.', route: r } : r
  const reply = await assist(
    {
      key: 'fixture',
      model: 'test',
      search: false,
      tasks: true,
      network: true,
      onQuote: (summary) => (quotes.push(summary), 'PREVIEW'),
      ...(flag
        ? {
            intelligence: {
              tasks,
              onTasks: (next: Task[]) => (after = next),
              onDeferred: () => {},
            },
          }
        : {}),
    },
    history,
    text,
    (async () => message(answer)) as typeof fetch,
  )
  return { reply, after: after ?? tasks, quotes }
}

function engine(
  text: string,
  taskOps: TaskOp[],
  { tasks = arabic(), history = [], language = 'ar' }: Options = {},
) {
  return createEngine({
    provider: { complete: async () => output(taskOps, language) },
    newId: () => 'new',
  })({
    userId: 'self',
    message: text,
    now: NOW,
    tasks,
    history: history.map((h) => ({ role: h.role, text: h.content })),
  })
}

const arabic = () => evalContext('self').tasks
const named = (first: string, second: string) => () => {
  const [a, b] = arabic()
  return [
    { ...a!, goal: first },
    { ...b!, goal: second },
  ]
}
const english = named('apartment for rent in Riyadh', 'AC technician today')
const change = (taskId: string): TaskOp => ({
  op: 'update',
  taskId,
  constraints: { budget: '30000' },
})

async function applied(text: string, ops: TaskOp[], options: Options = {}) {
  const tasks = options.tasks ?? arabic()
  const ids = ops.flatMap((op) => (op.op === 'update' ? [op.taskId] : []))
  const results = [
    (await whatsapp(text, ops, { ...options, tasks })).after,
    (await engine(text, ops, { ...options, tasks })).tasks,
  ]
  for (const after of results)
    for (const before of tasks) {
      const now = after.find((t) => t.id === before.id)
      if (ids.includes(before.id)) assert.equal(now?.constraints.budget, '30000', text)
      else assert.deepEqual(now, before, text + ' must not touch ' + before.id)
    }
}

const ASKS = /أي طلب|Which request|کون سی درخواست|किस अनुरोध|কোন অনুরোধ/
async function refused(text: string, ops: TaskOp[], options: Options = {}) {
  const tasks = options.tasks ?? arabic()
  const wa = await whatsapp(text, ops, { ...options, tasks })
  const out = await engine(text, ops, { ...options, tasks })
  // The chat list keeps open requests only
  assert.deepEqual(
    wa.after,
    tasks.filter((t) => t.status === 'open'),
    text,
  )
  assert.deepEqual(out.tasks, tasks, text)
  assert.ok(out.violations.includes('unclear_update_target'), text)
  assert.equal(out.violations.includes('unclear_update_value'), !!options.value, text)
  for (const reply of [wa.reply, out.reply]) {
    assert.match(reply, ASKS, text + ' -> ' + reply)
    for (const task of tasks.filter((t) => t.status === 'open'))
      assert.ok(reply.includes(task.goal), text + ' -> ' + reply)
    assert.doesNotMatch(reply, /تم التعديل/, text)
  }
  return { wa, out }
}

test('the reported case: the apartment was named and the technician chosen', async () => {
  await refused('غيّر ميزانية الشقة إلى ٣٠ ألف', [change('t2')])
  await applied('غيّر ميزانية الشقة إلى ٣٠ ألف', [change('t1')])
})

const languages = [
  {
    language: 'ar',
    flat: 'غيّر ميزانية الشقة إلى ٣٠ ألف',
    technician: 'خل ميزانية الفني ٣٠ ألف',
    goals: named('شقة للإيجار بالرياض', 'فني مكيف اليوم'),
    question: /أي طلب/,
  },
  {
    language: 'en',
    flat: 'change the apartment budget to 30000',
    technician: 'make the technician budget 30000',
    goals: english,
    question: /Which request/,
  },
  {
    language: 'ur',
    flat: 'اپارٹمنٹ کا بجٹ ۳۰ ہزار کر دیں',
    technician: 'ٹیکنیشن کا بجٹ ۳۰ ہزار کر دیں',
    goals: named('کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن'),
    question: /کون سی درخواست/,
  },
  {
    language: 'hi',
    flat: 'अपार्टमेंट का बजट 30 हज़ार कर दो',
    technician: 'टेक्नीशियन का बजट 30 हज़ार कर दो',
    goals: named('किराए का अपार्टमेंट', 'एसी टेक्नीशियन'),
    question: /किस अनुरोध/,
  },
  {
    language: 'bn',
    flat: 'অ্যাপার্টমেন্টের বাজেট ৩০ হাজার করে দিন',
    technician: 'টেকনিশিয়ানের বাজেট ৩০ হাজার করে দিন',
    goals: named('ভাড়ার অ্যাপার্টমেন্ট', 'এসি টেকনিশিয়ান'),
    question: /কোন অনুরোধ/,
  },
]

for (const { language, flat, technician, goals, question } of languages)
  test(`${language}: the named request changes alone and a conflict is asked about`, async () => {
    // Goals saved in the customer's language, and goals saved earlier in Arabic.
    for (const tasks of [goals(), arabic()]) {
      await applied(flat, [change('t1')], { tasks, language })
      await applied(technician, [change('t2')], { tasks, language })
      const { wa } = await refused(flat, [change('t2')], { tasks, language })
      assert.match(wa.reply, question)
      await refused(technician, [change('t1')], { tasks, language })
    }
  })

test('unknown, closed and repeated ids are never changed', async () => {
  const [flat, ac] = arabic()
  await refused('غير ميزانية الشقة', [change('t9')])
  for (const status of ['done', 'cancelled'] as const)
    await refused('غير ميزانية الشقة', [change('t1')], {
      tasks: [{ ...flat!, status }, ac!],
    })
  await refused('غير ميزانية الشقة', [change('t1')], {
    tasks: [flat!, { ...ac!, id: 't1' }],
  })
})

test('an ambiguous change is not applied', async () => {
  const [flat, ac] = arabic()
  const two = [flat!, ac!, { ...ac!, id: 't3', goal: 'فني ثلاجة' }]
  await refused('غير موعد الفني', [change('t2')], { tasks: two })
  await refused('خل الميزانية ٣٠ ألف', [change('t2')])
  await refused('غير ميزانية السيارة', [change('t1')])
  // Only the apartment was named, so the whole set of changes is held back.
  await refused('غير ميزانية الشقة', [change('t1'), change('t2')])
  await refused('غير ميزانية الشقة وخل الفني زي ما هو', [change('t2')])
  await refused('change the apartment budget, not the technician', [change('t2')], {
    tasks: english(),
    language: 'en',
  })
  // A "new" request identical to the other one is a change to it.
  await refused('غير ميزانية الشقة', [
    { op: 'create', ref: 'a', goal: ac!.goal, constraints: { budget: '30000' } },
  ])
})

test('correct changes that do not spell the name out still work', async () => {
  const [flat, ac] = arabic()
  await applied('غير ميزانية الأول إلى ٣٠ ألف', [change('t1')])
  await applied('خلها ٣٠ ألف', [change('t2')], { tasks: [ac!] })
  await applied('غير ميزانية الشقة إلى ٣٠ ألف وخل الفني زي ما هو', [change('t1')])
  await applied('الشقة والفني ميزانيتهم ٣٠ ألف', [change('t1'), change('t2')])
  await applied('خل الفني بالرياض ٣٠ ألف', [change('t2')])
  await applied('غير ميزانية صيانة الشقة إلى ٣٠ ألف', [change('t2')], {
    tasks: [flat!, { ...ac!, goal: 'صيانة الشقة' }],
  })
  // Answering the assistant's own question keeps talking about the same request.
  const history: Turn[] = [
    { role: 'user', content: 'أبي فني مكيف' },
    { role: 'assistant', content: 'بأي مدينة وحي تحتاج الخدمة؟' },
  ]
  await applied('حي النرجس، والميزانية ٣٠ ألف', [change('t2')], { history })
  await refused('حي النرجس، والميزانية ٣٠ ألف', [change('t1')], { history })
})

test('a cancellation and a change in one message each reach their own request', async () => {
  const ops: TaskOp[] = [{ op: 'cancel', taskId: 't2' }, change('t1')]
  const text = 'ألغ الفني وغير ميزانية الشقة إلى ٣٠ ألف'
  for (const after of [(await whatsapp(text, ops)).after, (await engine(text, ops)).tasks]) {
    assert.equal(after.find((t) => t.id === 't1')?.constraints.budget, '30000')
    assert.ok(!after.some((t) => t.id === 't2' && t.status === 'open'))
  }
})

test('a failed model call changes nothing in any of the five languages', async () => {
  for (const { flat, goals } of languages) {
    const tasks = goals()
    let after: Task[] | undefined
    const reply = await assist(
      {
        key: 'fixture',
        model: 'test',
        search: false,
        tasks: true,
        network: true,
        intelligence: { tasks, onTasks: (next) => (after = next), onDeferred: () => {} },
      },
      [],
      flat,
      (async () => new Response('', { status: 500 })) as typeof fetch,
    )
    assert.equal(after, undefined, flat)
    assert.match(reply, /ما غيّرت شي|nothing was changed/, flat)
  }
})

test('a quote for apartment maintenance stays a quote, not a property search', async () => {
  for (const [text, service, city, language] of [
    ['طلب تسعير صيانة الشقة بالرياض', 'صيانة الشقة', 'الرياض', 'ar'],
    ['أبي صيانة للشقة بالرياض', 'صيانة الشقة', 'الرياض', 'ar'],
    ['كم سعر تنظيف الشقة في جدة', 'تنظيف الشقة', 'جدة', 'ar'],
    ['I need a quote for apartment maintenance in Riyadh', 'apartment maintenance', 'Riyadh', 'en'],
    ['apartment cleaning in Riyadh', 'apartment cleaning', 'Riyadh', 'en'],
  ] as const)
    for (const flag of [true, false]) {
      const out = await whatsapp(
        text,
        [],
        { language, tasks: [] },
        { role: 'quotes', reply: '', service, city, publicQuery: service },
        flag,
      )
      assert.equal(out.quotes.length, 1, `${text} flag=${flag} -> ${out.reply}`)
    }
})

test('looking for an apartment is still a search', async () => {
  for (const [text, language] of [
    ['أبي شقة للإيجار بالرياض', 'ar'],
    ['شقة مكيفة للإيجار بالرياض', 'ar'],
    ['apartment for rent in Riyadh', 'en'],
  ] as const)
    for (const flag of [true, false]) {
      const out = await whatsapp(
        text,
        [],
        { language, tasks: [] },
        { role: 'quotes', reply: '', service: 'شقة', city: 'الرياض', publicQuery: 'شقة' },
        flag,
      )
      assert.equal(out.quotes.length, 0, `${text} flag=${flag}`)
    }
})

test('places joined by «و» each point at their own request', async () => {
  const both: TaskOp[] = [change('t1'), change('t2')]
  for (const text of ['غير ميزانية الأول والثاني إلى ٣٠ ألف', 'خل ميزانية الأول و الثاني ٣٠ ألف']) {
    await applied(text, both)
  }
})

test('a day in a goal does not name that request', async () => {
  for (const text of ['غير ميزانية الشقة اليوم إلى ٣٠ ألف', 'الشقة خل ميزانيتها ٣٠ ألف، أبيها اليوم']) {
    await applied(text, [change('t1')])
  }
})

const misstated = (text: string, ops: TaskOp[], options: Options = {}) =>
  refused(text, ops, { ...options, value: true })

// ---- TA-07: exceptions, negation and values ----

const set = (taskId: string, constraints: Record<string, string>): TaskOp => ({
  op: 'update',
  taskId,
  constraints,
})
const budget = (taskId: string, value: string) => set(taskId, { budget: value })
const both = [change('t1'), change('t2')]

/** Both paths apply exactly these constraints and nothing else. */
async function sets(text: string, ops: TaskOp[], options: Options = {}) {
  const tasks = options.tasks ?? arabic()
  const results = [
    (await whatsapp(text, ops, { ...options, tasks })).after,
    (await engine(text, ops, { ...options, tasks })).tasks,
  ]
  for (const after of results)
    for (const before of tasks) {
      const now = after.find((t) => t.id === before.id)
      const op = ops.find((o) => o.op === 'update' && o.taskId === before.id)
      if (op?.op === 'update')
        assert.deepEqual(now?.constraints, { ...before.constraints, ...op.constraints }, text)
      else assert.deepEqual(now, before, text + ' must not touch ' + before.id)
    }
}

test('the two reported exception cases leave the excluded request alone', async () => {
  await refused('غيّر ميزانية الكل إلا الفني إلى ٣٠ ألف', both)
  await refused('غيّر ميزانية الكل إلا الشقة إلى ٣٠ ألف', [change('t1')])
  await applied('غيّر ميزانية الكل إلا الفني إلى ٣٠ ألف', [change('t1')])
  await applied('غيّر ميزانية الكل إلا الشقة إلى ٣٠ ألف', [change('t2')])
})

test('other ways of excluding a request', async () => {
  for (const text of [
    'خل ميزانية كلها ما عدا الفني ٣٠ ألف',
    'خل ميزانية الاثنين باستثناء الفني ٣٠ ألف',
    'غير ميزانية الكل غير الفني إلى ٣٠ ألف',
    'غير ميزانية الكل من غير الفني إلى ٣٠ ألف',
    'غير ميزانية الكل بس مو الفني إلى ٣٠ ألف',
    'خل ميزانية الكل ٣٠ ألف بس الفني لا',
  ]) {
    await refused(text, both)
    await applied(text, [change('t1')])
  }
  for (const text of [
    'change the budget of all of them except the technician to 30000',
    'make all requests 30000 other than the technician',
    'set both budgets to 30000 but not the technician',
  ]) {
    await refused(text, both, { tasks: english(), language: 'en' })
    await applied(text, [change('t1')], { tasks: english(), language: 'en' })
  }
  for (const [language, text, first, second] of [
    ['ur', 'ٹیکنیشن کے علاوہ دونوں کا بجٹ ۳۰ ہزار کر دیں', 'کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن'],
    ['hi', 'टेक्नीशियन को छोड़कर दोनों का बजट 30 हज़ार कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन'],
    ['bn', 'টেকনিশিয়ান ছাড়া দুটোই বাজেট ৩০ হাজার করে দিন', 'ভাড়ার অ্যাপার্টমেন্ট', 'এসি টেকনিশিয়ান'],
  ] as const) {
    const options = { tasks: named(first, second)(), language }
    await refused(text, both, options)
    await applied(text, [change('t1')], options)
  }
})

test('an exception that names no request, or «الكل» applied to only one, is asked about', async () => {
  await refused('غير الكل إلا المدينة إلى ٣٠ ألف', both)
  await refused('غير ميزانية الكل إلى ٣٠ ألف', [change('t1')])
})

test('a cancellation keeps the excluded request', async () => {
  const cancel = (taskId: string): TaskOp => ({ op: 'cancel', taskId })
  for (const [text, language, tasks] of [
    ['ألغ الكل إلا الفني', 'ar', arabic()],
    ['ألغ الكل باستثناء الفني', 'ar', arabic()],
    ['ألغ الكل غير الفني', 'ar', arabic()],
    ['ألغ كل الطلبات من غير الفني', 'ar', arabic()],
    ['cancel everything except the technician', 'en', english()],
    ['cancel all requests other than the technician', 'en', english()],
  ] as const) {
    const options = { tasks: [...tasks], language }
    const wrong = [cancel('t1'), cancel('t2')]
    for (const after of [
      (await whatsapp(text, wrong, options)).after,
      (await engine(text, wrong, options)).tasks,
    ])
      assert.equal(after.filter((t) => t.status === 'open').length, 2, text)
    const out = await engine(text, [cancel('t1')], options)
    assert.deepEqual(
      out.tasks.map((t) => t.status),
      ['cancelled', 'open'],
      text,
    )
  }
})

test('the reported value case: the model wrote another amount', async () => {
  const text = 'غير ميزانية الشقة إلى ٢٠ ألف'
  await misstated(text, [change('t1')])
  await sets(text, [budget('t1', '20000')])
})

test('the same amount in digits, words and thousands of each language', async () => {
  for (const text of [
    'خل ميزانية الشقة ٣٠ ألف',
    'خل ميزانية الشقة ٣٠ الف ريال',
    'خل ميزانية الشقة ٣٠٠٠٠',
    'خل ميزانية الشقة 30,000',
    'خل ميزانية الشقة ٣٠٬٠٠٠',
    'خل ميزانية الشقة ثلاثين ألف',
    'خل ميزانية الشقة بثلاثين ألف',
    'خل ميزانية الشقة ۳۰ ألف',
  ])
    await sets(text, [budget('t1', '30000')])
  for (const value of ['30,000', '30000 ريال', '30 ألف'])
    await sets('خل ميزانية الشقة ٣٠ ألف', [budget('t1', value)])
  await sets('خل ميزانية الشقة خمسة وعشرين ألف', [budget('t1', '25000')])
  await sets('خل ميزانية الشقة ألف وخمسمية', [budget('t1', '1500')])
  await sets('خل ميزانية الشقة ألفين', [budget('t1', '2000')])
  await sets('خل ميزانية الشقة نص مليون', [budget('t1', '500000')])
  await sets('خل ميزانية الشقة من ٢٠ إلى ٣٠ ألف', [budget('t1', '20000-30000')])
  for (const text of [
    'change the apartment budget to 30k',
    'change the apartment budget to 30 thousand',
    'change the apartment budget to thirty thousand',
  ])
    await sets(text, [budget('t1', '30000')], { tasks: english(), language: 'en' })
  for (const [language, text, first, second] of [
    ['ur', 'اپارٹمنٹ کا بجٹ تیس ہزار کر دیں', 'کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن'],
    ['hi', 'अपार्टमेंट का बजट ३० हज़ार कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन'],
    ['hi', 'अपार्टमेंट का बजट तीस हज़ार कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन'],
    ['bn', 'অ্যাপার্টমেন্টের বাজেট ত্রিশ হাজার করে দিন', 'ভাড়ার অ্যাপার্টমেন্ট', 'এসি টেকনিশিয়ান'],
  ] as const) {
    const options = { tasks: named(first, second)(), language }
    await sets(text, [budget('t1', '30000')], options)
    await misstated(text, [budget('t1', '20000')], options)
  }
})

test('an amount that is missing, different or ambiguous is asked about', async () => {
  for (const [text, value] of [
    ['خل ميزانية الشقة أرخص', '30000'],
    ['خل ميزانية الشقة ٣ آلاف', '30000'],
    ['خل ميزانية الشقة ٣٠', '30000'],
    ['خل ميزانية الشقة عشرين ألف', '30000'],
    ['خل ميزانية الشقة ٢٠ ألف أو ٣٠ ألف', '30000'],
    ['خل ميزانية الشقة ٢٠ ألف', 'مفتوحة'],
  ] as const)
    await misstated(text, [budget('t1', value)])
  // The model repeats the old amount instead of the new one
  const tasks = arabic()
  tasks[0]!.constraints.budget = '30000'
  await misstated('خل ميزانية الشقة ٢٠ ألف', [budget('t1', '30000')], { tasks })
  // A "create" repeating an open goal with a wrong amount is the same change
  await misstated('غير ميزانية الشقة إلى ٢٠ ألف', [
    { op: 'create', ref: 'n1', goal: arabic()[0]!.goal, constraints: { budget: '30000' } },
  ])
})

test('a negated or replaced amount is not the new one', async () => {
  for (const text of [
    'لا تخليها ٣٠ ألف، خل ميزانية الشقة ٢٠ ألف',
    'ميزانية الشقة مو ٣٠ ألف، ٢٠ ألف',
    'غير ميزانية الشقة من ٣٠ ألف إلى ٢٠ ألف',
    'خل ميزانية الشقة ٢٠ ألف بدل ٣٠ ألف',
    'لا تغيرها إلى ٣٠ ألف، خل ميزانية الشقة ٢٠ ألف',
  ]) {
    await misstated(text, [budget('t1', '30000')])
    await sets(text, [budget('t1', '20000')])
  }
  const text = 'make the apartment budget 20000, not 30000'
  await misstated(text, [budget('t1', '30000')], { tasks: english(), language: 'en' })
  await sets(text, [budget('t1', '20000')], { tasks: english(), language: 'en' })
})

test('each request gets the amount written for it', async () => {
  for (const text of ['خل ميزانية الشقة ٢٠ ألف وميزانية الفني ٥٠٠', 'خل ٢٠ ألف للشقة و ٥٠٠ للفني']) {
    await misstated(text, [budget('t1', '500'), budget('t2', '20000')])
    await sets(text, [budget('t1', '20000'), budget('t2', '500')])
  }
  await sets('الشقة والفني خل ميزانيتهم ٣٠ ألف', both)
  await sets('خل ميزانية الشقة ٣٠ ألف و ٣ غرف', [set('t1', { budget: '30000', rooms: '3' })])
  // A cancellation beside a change does not disturb either
  await sets('ألغ الفني وغير ميزانية الشقة إلى ٢٠ ألف', [budget('t1', '20000')])
})

test('hours, and answers to our own question', async () => {
  await sets('خل موعد الفني الساعة ٥ العصر', [set('t2', { time: '17:00' })])
  await misstated('خل موعد الفني الساعة ٥ العصر', [set('t2', { time: '18:00' })])
  const asked = (question: string, before = 'أبي شقة') => [
    { role: 'user' as const, content: before },
    { role: 'assistant' as const, content: question },
  ]
  await sets('٣٠ ألف', [budget('t1', '30000')], { history: asked('كم ميزانيتك للشقة؟') })
  await sets('إيه', [budget('t1', '30000')], {
    history: asked('أعدل ميزانية الشقة إلى ٣٠ ألف؟'),
  })
  await misstated('لا', [budget('t1', '30000')], {
    history: asked('أعدل ميزانية الشقة إلى ٣٠ ألف؟'),
  })
  await sets('الشقة', [budget('t1', '30000')], {
    history: asked('أي طلب تقصد؟', 'خل الميزانية ٣٠ ألف'),
  })
})

test('«عدل الأول وبس» is refused when the model changes both', async () => {
  await refused('عدل الأول وبس يا غالي', both)
  await refused('عدل الأول وبس يا غالي', [set('t1', { note: 'x' }), set('t2', { note: 'x' })])
  await sets('عدل الأول وبس يا غالي', [set('t1', { note: 'x' })])
})

test('everyday ways of stating a limit, a count or a date are not refused', async () => {
  for (const text of [
    'خل ميزانية الشقة ما تتعدى ٣٠ ألف',
    'ميزانية الشقة لا تزيد عن ٣٠ ألف',
    'خل ميزانية الشقة أقل من ٣٠ ألف',
    'خل ميزانية الشقة ما تزيد على ٣٠ ألف',
    'خل ميزانية الشقة ٣٠ ألف ورقمي 0501234567',
    'خل ميزانية الشقة مليون ومية ألف',
  ])
    await sets(text, [budget('t1', text.includes('مليون') ? '1100000' : '30000')])
  await sets('make the apartment budget no more than 30000', [budget('t1', '30000')], {
    tasks: english(),
    language: 'en',
  })
  await sets('خل الشقة غرفتين', [set('t1', { rooms: '2' })])
  await sets('خل الشقة ثلاث غرف', [set('t1', { rooms: '3 غرف' })])
  await sets('خل موعد الفني بعد ٣ أيام', [set('t2', { date: '2026-12-30' })])
  await sets('خل موعد الفني يوم ٣', [set('t2', { date: '2027-01-03' })])
  await refused('خل موعد الفني يوم ٣', [set('t2', { date: '2027-01-04' })], { value: true })
  await applied('غير ميزانية كل الطلبات إلا الفني إلى ٣٠ ألف', [change('t1')])
  await refused('غير ميزانية كل الطلبات إلا الفني إلى ٣٠ ألف', both)
})

// ---- TA-08: hours, days and places ----

const time = (value: string) => set('t2', { time: value })
const date = (value: string) => set('t2', { date: value })
const city = (value: string) => set('t1', { city: value })

/** For each message: every good value is saved, every bad one is asked about. */
async function judged(cases: [string, TaskOp[], TaskOp[]][], options: () => Options = () => ({})) {
  for (const [text, good, bad] of cases) {
    for (const op of good) await sets(text, [op], options())
    for (const op of bad) await misstated(text, [op], options())
  }
}

test('morning and afternoon are not interchangeable', async () => {
  await judged([
    [
      'خل موعد الفني الساعة ٥ العصر',
      [time('17:00'), time('٥ العصر'), time('5:00 PM')],
      [
        time('05:00'),
        time('٥ الصبح'),
        time('5'),
        time('18:00'),
        time('17:30'),
        time('2026-12-27T17:00'),
      ],
    ],
    ['خل موعد الفني الساعة ٥ الصباح', [time('05:00'), time('5 am')], [time('17:00')]],
    ['خل موعد الفني الساعة خمسة العصر', [time('17:00')], [time('05:00')]],
    ['خل موعد الفني الساعة ٥ ونص العصر', [time('17:30')], [time('17:00'), time('05:30')]],
    ['خل موعد الفني الساعة ٥ إلا ربع العصر', [time('16:45')], [time('17:15')]],
    ['خل موعد الفني ٨ بالليل', [time('20:00')], [time('08:00')]],
    ['خل موعد الفني الساعة ١٧', [time('17:00')], [time('05:00')]],
    ['مو ٥ الصبح، خل موعد الفني ٥ العصر', [time('17:00')], [time('05:00')]],
    ['غير موعد الفني من ٣ العصر إلى ٥ العصر', [time('17:00')], [time('15:00')]],
    ['خل موعد الفني العصر', [time('العصر')], [time('16:00'), time('الصبح')]],
    ['خل موعد الفني الساعة ٥', [], [time('05:00'), time('17:00')]],
    ['خل موعد الفني ٥ العصر أو ٦ العصر', [], [time('17:00')]],
  ])
  await judged(
    [
      ['make the technician time 5 pm', [time('17:00')], [time('05:00')]],
      ['make the technician time 5 am', [time('05:00')], [time('17:00')]],
    ],
    () => ({ tasks: english(), language: 'en' }),
  )
  for (const [language, text, flat, tech, good, bad] of [
    ['ur', 'ٹیکنیشن کا وقت شام 5 بجے کر دیں', 'کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن', '17:00', '05:00'],
    ['hi', 'टेक्नीशियन का समय सुबह 5 बजे कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन', '05:00', '17:00'],
    [
      'bn',
      'টেকনিশিয়ানের সময় বিকাল ৫টায় করে দিন',
      'ভাড়ার অ্যাপার্টমেন্ট',
      'এসি টেকনিশিয়ান',
      '17:00',
      '05:00',
    ],
  ] as const)
    await judged([[text, [time(good)], [time(bad)]]], () => ({
      tasks: named(flat, tech)(),
      language,
    }))
})

test('the city written is the city saved', async () => {
  await judged([
    [
      'غير مدينة الشقة إلى جدة',
      [city('جدة'), city('Jeddah'), city('جده')],
      [city('الدمام'), city('الرياض'), city('أبها')],
    ],
    ['غير مدينة الشقة إلى الدمام', [city('الدمام')], [city('جدة')]],
    ['غير مدينة الشقة من الرياض إلى جدة', [city('جدة')], [city('الرياض')]],
    ['خل مدينة الشقة جدة مو الدمام', [city('جدة')], [city('الدمام')]],
    ['خل الشقة في جدة أو الدمام', [], [city('جدة'), city('الدمام')]],
    ['غير مدينة الشقة', [], [city('جدة')]],
    ['خل حي الشقة النرجس', [set('t1', { district: 'النرجس' })], [set('t1', { district: 'العليا' })]],
  ])
  await judged(
    [['change the apartment city to Jeddah', [city('جدة'), city('Jeddah')], [city('Dammam')]]],
    () => ({ tasks: english(), language: 'en' }),
  )
  for (const [language, text, flat, tech] of [
    ['ur', 'اپارٹمنٹ کا شہر جدہ کر دیں', 'کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن'],
    ['hi', 'अपार्टमेंट का शहर जेद्दा कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन'],
    ['bn', 'অ্যাপার্টমেন্টের শহর জেদ্দা করে দিন', 'ভাড়ার অ্যাপার্টমেন্ট', 'এসি টেকনিশিয়ান'],
  ] as const)
    await judged([[text, [city('جدة')], [city('الدمام')]]], () => ({
      tasks: named(flat, tech)(),
      language,
    }))
  await judged([['غير مدينة الكل إلا الفني إلى جدة', [city('جدة')], [city('الدمام')]]])
  await misstated('خل الشقة في جدة والفني في الدمام', [
    set('t1', { city: 'الدمام' }),
    set('t2', { city: 'جدة' }),
  ])
})

test('relative days are counted from today in Riyadh', async () => {
  await judged([
    [
      'خل موعد الفني بكرة',
      [date('2026-12-28'), date('بكرة'), date('غدا')],
      [date('2027-01-14'), date('2026-12-27'), date('اليوم')],
    ],
    ['خل موعد الفني بعد بكرة', [date('2026-12-29')], [date('2026-12-28')]],
    ['خل موعد الفني اليوم', [date('2026-12-27')], [date('2026-12-26'), date('2026-12-28')]],
    ['خل موعد الفني يوم الخميس', [date('2026-12-31')], [date('2027-01-07')]],
    ['خل موعد الفني يوم الاثنين', [date('2026-12-28')], [date('2027-01-04')]],
    ['مو بكرة، خل موعد الفني بعد بكرة', [date('2026-12-29')], [date('2026-12-28')]],
    ['خل موعد الفني يوم الأحد', [], [date('2026-12-27'), date('2027-01-03')]],
    ['خل موعد الفني الأسبوع الجاي', [], [date('2027-01-03')]],
    ['خل موعد الفني بكرة أو بعده', [], [date('2026-12-28')]],
  ])
  await judged(
    [['move the technician appointment to tomorrow', [date('2026-12-28')], [date('2027-01-14')]]],
    () => ({ tasks: english(), language: 'en' }),
  )
  for (const [language, text, flat, tech] of [
    ['ur', 'ٹیکنیشن کا وقت کل کر دیں', 'کرائے کا اپارٹمنٹ', 'اے سی ٹیکنیشن'],
    ['hi', 'टेक्नीशियन का समय कल कर दो', 'किराए का अपार्टमेंट', 'एसी टेक्नीशियन'],
    ['bn', 'টেকনিশিয়ানের সময় আগামীকাল করে দিন', 'ভাড়ার অ্যাপার্টমেন্ট', 'এসি টেকনিশিয়ান'],
  ] as const)
    await judged([[text, [date('2026-12-28')], [date('2027-01-14')]]], () => ({
      tasks: named(flat, tech)(),
      language,
    }))
  // A day and an hour together: losing either one is not what was asked
  const both = 'خل موعد الفني بكرة الساعة ٥ العصر'
  await sets(both, [set('t2', { date: '2026-12-28', time: '17:00' })])
  await sets(both, [time('2026-12-28T17:00')])
  await misstated(both, [time('17:00')])
  await misstated(both, [date('2026-12-28')])
})

test('a written date is accepted, another one is not', async () => {
  await judged([
    [
      'خل موعد الفني يوم ٣ يناير ٢٠٢٧',
      [date('2027-01-03'), date('3 يناير 2027')],
      [date('2027-02-03'), date('2027-01-04'), date('2026-01-03')],
    ],
    ['خل موعد الفني ٣ يناير', [date('2027-01-03')], [date('2028-01-03')]],
    ['خل موعد الفني 3/1/2027', [date('2027-01-03')], [date('2027-03-01')]],
    ['خل موعد الفني يوم ٣', [date('2027-01-03')], [date('2027-02-03')]],
    ['غير موعد الفني من يوم ٣ يناير إلى يوم ٥ يناير', [date('2027-01-05')], [date('2027-01-03')]],
    ['خل موعد الفني ٣١ فبراير', [], [date('2027-02-28')]],
  ])
  await judged(
    [['make the technician date 3 January 2027', [date('2027-01-03')], [date('2027-01-30')]]],
    () => ({ tasks: english(), language: 'en' }),
  )
})

test('the model is told today’s date in Riyadh', () => {
  const { user } = buildPrompt({
    userId: 'self',
    message: 'بكرة',
    now: NOW,
    tasks: [],
    history: [],
  } as unknown as Parameters<typeof buildPrompt>[0])
  assert.match(user, /"today":"2026-12-27"/)
  assert.match(user, /"timezone":"Asia\/Riyadh"/)
})

const asking = (question: string, before: string) => ({
  history: [
    { role: 'user' as const, content: before },
    { role: 'assistant' as const, content: question },
  ],
})

test('answers to our own question carry the hour, day or city', async () => {
  const hour = asking('الساعة ٥ الصبح أو العصر؟', 'خل موعد الفني الساعة ٥')
  await sets('العصر', [time('17:00')], hour)
  await misstated('العصر', [time('05:00')], hour)
  await sets('بكرة', [date('2026-12-28')], asking('أي يوم تبي الفني؟', 'غير موعد الفني'))
  const yes = asking('أغير مدينة الشقة إلى جدة؟', 'غير مدينة الشقة')
  await sets('إيه', [city('جدة')], yes)
  await misstated('لا', [city('جدة')], yes)
  await misstated('إيه', [city('الدمام')], yes)
})

test('exceptions, negation and other requests in the same message', async () => {
  await sets('خل موعد الكل إلا الشقة بكرة', [date('2026-12-28')])
  await refused('خل موعد الكل إلا الشقة بكرة', [set('t1', { date: '2026-12-28' })])
  await sets('بدل بكرة خل موعد الفني الخميس', [date('2026-12-31')])
  await refused('لا تخلي موعد الفني بكرة', [date('2026-12-28')])
  await sets('خل ميزانية الشقة ٣٠ ألف وموعد الفني ٥ العصر', [budget('t1', '30000'), time('17:00')])
  await misstated('خل ميزانية الشقة ٣٠ ألف وموعد الفني ٥ العصر', [budget('t1', '30000'), time('05:00')])
  await misstated('خل مدينة الشقة جدة وموعد الفني بكرة', [city('جدة'), date('2027-01-14')])
  const plumber: TaskOp = { op: 'create', ref: 'p', goal: 'سباك', constraints: { date: '2026-12-31' } }
  const after = (await engine('خل موعد الفني بكرة وأبي سباك الخميس', [date('2026-12-28'), plumber]))
    .tasks
  assert.equal(after.find((t) => t.id === 't2')?.constraints.date, '2026-12-28')
  assert.equal(after.find((t) => t.id === 'new')?.constraints.date, '2026-12-31')
})

test('other clock, date and city writings', async () => {
  await judged([
    ['خل موعد الفني الساعة ٥:٣٠ العصر', [time('17:30')], [time('17:00'), time('05:30')]],
    ['خل موعد الفني ١٢ الظهر', [time('12:00')], [time('00:00')]],
    ['خل موعد الفني ١٢ بالليل', [time('00:00')], [time('12:00')]],
    ['خل موعد الفني ٣/١', [date('2027-01-03')], [date('2027-03-01')]],
    ['خل موعد الفني بكرة', [], [date('مرن'), time('مرن'), time('17:00')]],
    ['خل موعد الفني الصبح', [time('الصبح')], [time('09:00'), time('العصر')]],
    ['خل موعد الفني بعد أسبوع', [date('2027-01-03')], [date('2027-01-04')]],
    ['غير المدينة للشقة إلى المدينة المنورة', [city('المدينة المنورة'), city('Madinah')], [city('جدة')]],
    ['غير مدينة الشقة لجدة', [city('جدة')], [city('الدمام')]],
    ['غير موعد الفني لبكرة', [date('2026-12-28')], [date('2027-01-14')]],
    ['غير موعد الفني للخميس', [date('2026-12-31')], [date('2027-01-07')]],
    // Saying nothing was saved is better than «تم» with nothing changed
    ['غير مدينة الشقة إلى جدة', [], [set('t1', {})]],
  ])
  await judged([['move the technician appointment to next week', [], [date('2027-01-03')]]], () => ({
    tasks: english(),
    language: 'en',
  }))
  // A day already saved may be repeated with the new hour
  const dated = () => {
    const [flat, tech] = arabic()
    return { tasks: [flat!, { ...tech!, constraints: { date: '2026-12-31' } }] }
  }
  await judged(
    [['خل موعد الفني الساعة ٥ العصر', [time('2026-12-31T17:00')], [time('2027-01-01T17:00')]]],
    dated,
  )
})

test('greetings, request names and street names are not read as another day or city', async () => {
  await judged([
    ['صباح الخير، خل موعد الفني بكرة', [date('2026-12-28')], [date('2026-12-27')]],
    ['مساء النور خل موعد الفني الساعة ٥ العصر', [time('17:00')], [time('05:00')]],
    ['خل موعد فني اليوم بكرة', [date('2026-12-28')], [date('2026-12-27')]],
    ['خل حي الشقة طريق مكة', [set('t1', { district: 'طريق مكة' })], [city('جدة')]],
    ['خل موعد الفني بكرة واذا قريب من العصر احسن', [], [date('2027-01-14')]],
  ])
  await judged(
    [
      [
        'good morning, move the technician appointment to tomorrow',
        [date('2026-12-28')],
        [date('2026-12-27')],
      ],
      ['I am moving the technician appointment to tomorrow', [date('2026-12-28')], [date('2027-01-14')]],
    ],
    () => ({ tasks: english(), language: 'en' }),
  )
  await sets('make the apartment on the 3rd floor', [set('t1', { floor: '3' })], {
    tasks: english(),
    language: 'en',
  })
})

// ---- TA-09: new requests ----

const create = (goal: string, constraints: Record<string, string>, ref = 'r1'): TaskOp => ({
  op: 'create',
  ref,
  goal,
  constraints,
})
const quoting = (city: string, service: string, over: Record<string, string> = {}) => ({
  role: 'quotes',
  city,
  service,
  publicQuery: `${service} في ${city}`,
  reply: '',
  ...over,
})

async function both_(text: string, ops: TaskOp[], options: Options, routeOver = {}) {
  const tasks = options.tasks ?? []
  const wa = await whatsapp(text, ops, { ...options, tasks }, routeOver)
  const out = await engine(text, ops, { ...options, tasks })
  return { tasks, wa, out }
}
const fresh = (before: Task[], after: Task[]) => after.filter((t) => !before.some((b) => b.id === t.id))

/** Both paths save exactly these new requests and ask nothing about them. */
async function made(
  text: string,
  ops: TaskOp[],
  expected: Record<string, string>[],
  options: Options = {},
  routeOver: Record<string, string> = {},
) {
  const { tasks, wa, out } = await both_(text, ops, options, routeOver)
  for (const after of [wa.after, out.tasks])
    assert.deepEqual(
      fresh(tasks, after).map((t) => t.constraints),
      expected,
      text,
    )
  assert.ok(!out.violations.includes('unclear_new_value'), text)
  return wa
}

/** Both paths keep only what matches, ask for the rest and build no quote. */
async function gapped(
  text: string,
  ops: TaskOp[],
  expected: Record<string, string>[],
  asks: RegExp,
  wrong: RegExp,
  options: Options = {},
  routeOver: Record<string, string> = {},
) {
  const { tasks, wa, out } = await both_(text, ops, options, routeOver)
  for (const after of [wa.after, out.tasks]) {
    const added = fresh(tasks, after)
    assert.deepEqual(
      added.map((t) => t.constraints),
      expected,
      text,
    )
    for (const t of added) assert.doesNotMatch(t.goal, wrong, text)
    for (const before of tasks)
      assert.ok(
        after.some((t) => t.id === before.id),
        text + ' lost ' + before.id,
      )
  }
  assert.deepEqual(wa.quotes, [], text + ' quoted')
  for (const reply of [wa.reply, out.reply]) {
    assert.match(reply, asks, text)
    assert.doesNotMatch(reply, wrong, text + ' repeated the wrong value')
  }
  return { wa, out }
}

const tech = (constraints: Record<string, string>, goal = 'فني مكيف') => create(goal, constraints)

test('the four reported wrong values of a new request', async () => {
  await gapped(
    'أبي فني مكيف في جدة',
    [tech({ city: 'الدمام' }, 'فني مكيف بالدمام')],
    [{}],
    /أي مدينة/,
    /الدمام/,
    {},
    quoting('الدمام', 'فني مكيف'),
  )
  await gapped(
    'أبي فني مكيف في جدة الساعة ٥ الصبح',
    [tech({ city: 'جدة', time: '17:00' })],
    [{ city: 'جدة' }],
    /أي ساعة/,
    /17:00|العصر|أي مدينة/,
    {},
    quoting('جدة', 'فني مكيف', { publicQuery: 'فني مكيف في جدة الساعة 17:00' }),
  )
  await gapped(
    'أبي فني مكيف في جدة بكرة',
    [tech({ city: 'جدة', date: '2027-01-14' })],
    [{ city: 'جدة' }],
    /أي يوم/,
    /2027-01-14|أي مدينة/,
    {},
    quoting('جدة', 'فني مكيف', { publicQuery: 'فني مكيف في جدة 2027-01-14' }),
  )
  await gapped(
    'أبي شقة للإيجار في جدة ميزانيتي ٢٠ ألف',
    [create('شقة للإيجار', { city: 'جدة', budget: '30000' })],
    [{ city: 'جدة' }],
    /كم المبلغ/,
    /30000|٣٠/,
    {},
    { role: 'followup', city: 'جدة', reply: 'سجلت ميزانيتك 30000.' },
  )
})

test('matching values of a new request are saved and quoted', async () => {
  const wa = await made(
    'أبي فني مكيف في جدة بكرة الساعة ٥ الصبح',
    [tech({ city: 'جدة', date: '2026-12-28', time: '05:00' })],
    [{ city: 'جدة', date: '2026-12-28', time: '05:00' }],
    {},
    quoting('جدة', 'فني مكيف', { publicQuery: 'فني مكيف في جدة بكرة الساعة ٥ الصبح' }),
  )
  assert.deepEqual(wa.quotes, ['فني مكيف في جدة بكرة الساعة ٥ الصبح'])
  await made(
    'أبي شقة غرفتين في جدة ميزانيتي ٢٠ ألف',
    [create('شقة للإيجار', { city: 'جدة', rooms: '2', budget: '20000 ريال' })],
    [{ city: 'جدة', rooms: '2', budget: '20000 ريال' }],
  )
  await made('أبي مكيفين يتنظفون', [tech({ quantity: '2' })], [{ quantity: '2' }])
  await made(
    'أبي سطحة من جدة للرياض الحين',
    [create('سطحة', { from: 'جدة', to: 'الرياض', date: '2026-12-27' })],
    [{ from: 'جدة', to: 'الرياض', date: '2026-12-27' }],
  )
  await made('أبي فني مو في الدمام، في جدة', [tech({ city: 'جدة' })], [{ city: 'جدة' }])
})

test('a value nobody wrote is not saved', async () => {
  // Nothing to contradict: an implied count stays, a city nobody gave is asked for
  await made(
    'أبي فني مكيف في جدة',
    [tech({ city: 'جدة', quantity: '1' })],
    [{ city: 'جدة', quantity: '1' }],
  )
  await gapped(
    'أبي فني مكيف',
    [tech({ city: 'الرياض' })],
    [{}],
    /أي مدينة/,
    /الرياض/,
    {},
    quoting('الرياض', 'فني مكيف'),
  )
})

test('two new requests in one message keep their own values', async () => {
  const text = 'أبي فني مكيف بجدة بكرة، وسباك بالدمام الخميس'
  const ac = (city: string, date: string) => create('فني مكيف', { city, date }, 'a')
  const pipe = (city: string, date: string) => create('سباك', { city, date }, 'b')
  await made(
    text,
    [ac('جدة', '2026-12-28'), pipe('الدمام', '2026-12-31')],
    [
      { city: 'جدة', date: '2026-12-28' },
      { city: 'الدمام', date: '2026-12-31' },
    ],
  )
  await gapped(
    text,
    [ac('الدمام', '2026-12-31'), pipe('جدة', '2026-12-28')],
    [{}, {}],
    /فني مكيف[^\n]*أي مدينة[^\n]*\n[^\n]*سباك/,
    /2026-12/,
  )
  await gapped(
    text,
    [ac('جدة', '2026-12-28'), pipe('جدة', '2026-12-31')],
    [{ city: 'جدة', date: '2026-12-28' }, { date: '2026-12-31' }],
    /سباك[^\n]*أي مدينة/,
    /أي يوم|فني مكيف»: أي/,
  )
  await made(
    'أبي فني مكيف وسباك بجدة',
    [create('فني مكيف', { city: 'جدة' }, 'a'), create('سباك', { city: 'جدة' }, 'b')],
    [{ city: 'جدة' }, { city: 'جدة' }],
  )
})

test('a new request beside a change to an open one', async () => {
  const text = 'خل مدينة الشقة جدة وأبي سباك بالدمام'
  const good = await both_(text, [city('جدة'), create('سباك', { city: 'الدمام' })], {
    tasks: arabic(),
  })
  for (const after of [good.wa.after, good.out.tasks]) {
    assert.equal(after.find((t) => t.id === 't1')?.constraints.city, 'جدة')
    assert.equal(fresh(good.tasks, after)[0]?.constraints.city, 'الدمام')
    assert.deepEqual(
      after.find((t) => t.id === 't2'),
      good.tasks[1],
    )
  }
  const swapped = await both_(text, [city('الدمام'), create('سباك', { city: 'جدة' })], {
    tasks: arabic(),
  })
  for (const after of [swapped.wa.after, swapped.out.tasks]) {
    assert.deepEqual(
      after.find((t) => t.id === 't1'),
      swapped.tasks[0],
    )
    assert.deepEqual(fresh(swapped.tasks, after)[0]?.constraints, {})
  }
  assert.deepEqual(swapped.wa.quotes, [])
  const money = 'خل ميزانية الشقة ٣٠ ألف وأبي سباك بميزانية ٥ آلاف'
  const paid = await both_(money, [budget('t1', '30000'), create('سباك', { budget: '5000' })], {
    tasks: arabic(),
  })
  for (const after of [paid.wa.after, paid.out.tasks]) {
    assert.equal(after.find((t) => t.id === 't1')?.constraints.budget, '30000')
    assert.equal(fresh(paid.tasks, after)[0]?.constraints.budget, '5000')
  }
})

test('the answer to the question completes the request', async () => {
  const first = await gapped(
    'أبي فني مكيف في جدة',
    [tech({ city: 'الدمام' })],
    [{}],
    /أي مدينة/,
    /الدمام/,
  )
  const tasks = first.wa.after
  const options = {
    tasks,
    history: [
      { role: 'user' as const, content: 'أبي فني مكيف في جدة' },
      { role: 'assistant' as const, content: first.wa.reply },
    ],
  }
  const answer = set(tasks[0]!.id, { city: 'جدة' })
  const wa = await whatsapp('جدة', [answer], options, quoting('جدة', 'فني مكيف'))
  assert.equal(wa.after[0]?.constraints.city, 'جدة')
  assert.deepEqual(wa.quotes, ['فني مكيف في جدة'])
})

test('a quote is not built from route fields the customer did not write', async () => {
  for (const over of [
    quoting('الدمام', 'فني مكيف'),
    quoting('جدة', 'فني مكيف', { publicQuery: 'فني مكيف في الدمام' }),
  ]) {
    const wa = await whatsapp('أبي تسعيرة فني مكيف في جدة', [], { tasks: [] }, over)
    assert.deepEqual(wa.quotes, [])
    assert.match(wa.reply, /أي مدينة/)
    assert.doesNotMatch(wa.reply, /الدمام/)
  }
  // The module failed, the old router answers: the same words decide
  let calls = 0
  const quotes: string[] = []
  const reply = await assist(
    {
      key: 'fixture',
      model: 'test',
      search: false,
      tasks: true,
      network: true,
      onQuote: (summary) => (quotes.push(summary), 'PREVIEW'),
      intelligence: { tasks: [], onTasks: () => {}, onDeferred: () => {} },
    },
    [],
    'أبي تسعيرة فني مكيف في جدة',
    (async () =>
      calls++
        ? message(route(quoting('الدمام', 'فني مكيف')))
        : new Response('down', { status: 500 })) as typeof fetch,
  )
  assert.deepEqual(quotes, [])
  assert.match(reply, /أي مدينة/)
})

test('new requests in other languages', async () => {
  for (const [language, text, goal, asks] of [
    ['en', 'I need an AC technician in Jeddah', 'AC technician', /Which city/],
    ['ur', 'مجھے جدہ میں اے سی ٹیکنیشن چاہیے', 'اے سی ٹیکنیشن', /کون سا شہر/],
    ['hi', 'मुझे जेद्दा में एसी टेक्नीशियन चाहिए', 'एसी टेक्नीशियन', /कौन सा शहर/],
    ['bn', 'আমার জেদ্দায় এসি টেকনিশিয়ান দরকার', 'এসি টেকনিশিয়ান', /কোন শহর/],
  ] as const) {
    await made(text, [create(goal, { city: 'Jeddah' })], [{ city: 'Jeddah' }], { language })
    await gapped(text, [create(goal, { city: 'Dammam' })], [{}], asks, /Dammam|الدمام/, { language })
  }
})

test('a range and a second request of the same kind are not asked about', async () => {
  const budgetRange = { rooms: '3', budget: '20000-30000' }
  await made(
    'أبي شقة ٣ غرف، ميزانيتي من ٢٠ إلى ٣٠ ألف',
    [create('شقة للبيع', budgetRange)],
    [budgetRange],
    { tasks: arabic() },
  )
  await made(
    'أبي سطحة من جدة للرياض',
    [create('سطحة', { from: 'جدة', to: 'الرياض' })],
    [{ from: 'جدة', to: 'الرياض' }],
  )
})

test('«الحين» means today only when no other day is written', async () => {
  await gapped(
    'أبي فني مكيف، مو الحين، بكرة',
    [tech({ date: '2026-12-27' })],
    [{}],
    /أي يوم/,
    /2026-12-27/,
  )
  await made('أبي فني مكيف الحين', [tech({ date: '2026-12-27' })], [{ date: '2026-12-27' }])
})

// ---- TA-10: origin and destination, and two requests in one message ----

const move = (from: string, to: string, date: string, goal = 'نقل عفش') =>
  create(goal, { from, to, date }, 'm')
const sink = (city: string, date: string, goal = 'سباك') => create(goal, { city, date }, 's')
const TOMORROW = '2026-12-28'
const TODAY = '2026-12-27'

const LANGUAGES = [
  {
    language: 'ar',
    text: 'أبي أنقل عفش من جدة للرياض بكرة، والمغسلة تسرب بالدمام اليوم',
    back: 'أبي أنقل عفش من الرياض لجدة بكرة، والمغسلة تسرب بالدمام اليوم',
    goals: ['نقل عفش', 'سباك'],
    from: /من أي مدينة/,
    to: /إلى أي مدينة/,
  },
  {
    language: 'en',
    text: 'I need to move furniture from Jeddah to Riyadh tomorrow, and the sink is leaking in Dammam today',
    back: 'I need to move furniture from Riyadh to Jeddah tomorrow, and the sink is leaking in Dammam today',
    goals: ['Furniture move', 'Plumber'],
    from: /From which city/,
    to: /To which city/,
  },
  {
    language: 'ur',
    text: 'مجھے کل جدہ سے ریاض سامان منتقل کرنا ہے، اور آج دمام میں سنک لیک ہو رہا ہے',
    back: 'مجھے کل ریاض سے جدہ سامان منتقل کرنا ہے، اور آج دمام میں سنک لیک ہو رہا ہے',
    goals: ['سامان منتقلی', 'پلمبر'],
    from: /کس شہر سے/,
    to: /کس شہر تک/,
  },
  {
    language: 'hi',
    text: 'मुझे कल जेद्दा से रियाद सामान ले जाना है, और आज दम्माम में सिंक लीक हो रहा है',
    back: 'मुझे कल रियाद से जेद्दा सामान ले जाना है, और आज दम्माम में सिंक लीक हो रहा है',
    goals: ['सामान शिफ्टिंग', 'प्लंबर'],
    from: /किस शहर से/,
    to: /किस शहर तक/,
  },
  {
    language: 'bn',
    text: 'আমার কাল জেদ্দা থেকে রিয়াদে মালামাল নিতে হবে, আর আজ দাম্মামে সিঙ্ক লিক করছে',
    back: 'আমার কাল রিয়াদ থেকে জেদ্দায় মালামাল নিতে হবে, আর আজ দাম্মামে সিঙ্ক লিক করছে',
    goals: ['মালামাল স্থানান্তর', 'প্লাম্বার'],
    from: /কোন শহর থেকে/,
    to: /কোন শহরে/,
  },
]

for (const l of LANGUAGES) {
  const [haul, pipe] = l.goals as [string, string]
  const options = { language: l.language }
  const a = (from: string, to: string, date = TOMORROW) => move(from, to, date, haul)
  const b = (city: string, date = TODAY) => sink(city, date, pipe)

  test(`${l.language}: both directions are saved as written and refused when turned`, async () => {
    for (const [text, from, to] of [
      [l.text, 'Jeddah', 'Riyadh'],
      [l.back, 'Riyadh', 'Jeddah'],
    ] as const) {
      await made(
        text,
        [a(from, to), b('Dammam')],
        [
          { from, to, date: TOMORROW },
          { city: 'Dammam', date: TODAY },
        ],
        options,
      )
      const { wa } = await gapped(
        text,
        [a(to, from), b('Dammam')],
        [{ date: TOMORROW }, { city: 'Dammam', date: TODAY }],
        l.from,
        /Jeddah|Riyadh|جدة|الرياض/,
        options,
      )
      assert.match(wa.reply, l.to)
    }
  })

  test(`${l.language}: details of the two requests are not exchanged`, async () => {
    await gapped(
      l.text,
      [a('Jeddah', 'Dammam'), b('Riyadh')],
      [{ from: 'Jeddah', date: TOMORROW }, { date: TODAY }],
      l.to,
      /Dammam|الدمام/,
      options,
    )
    await gapped(
      l.text,
      [a('Jeddah', 'Riyadh', TODAY), b('Dammam', TOMORROW)],
      [{ from: 'Jeddah', to: 'Riyadh' }, { city: 'Dammam' }],
      /\n[^\n]*\n/,
      /2026-12/,
      options,
    )
  })
}

test('a quote never carries a turned or borrowed city', async () => {
  const text = LANGUAGES[0]!.text
  const ops = [move('جدة', 'الرياض', TOMORROW), sink('الدمام', TODAY)]
  const good = await whatsapp(
    text,
    ops,
    { tasks: [] },
    quoting('جدة', 'نقل عفش', { publicQuery: 'نقل عفش من جدة إلى الرياض' }),
  )
  assert.deepEqual(good.quotes, ['نقل عفش من جدة إلى الرياض'])
  for (const publicQuery of [
    'نقل عفش من الرياض إلى جدة',
    'نقل عفش من جدة إلى الدمام',
    'نقل عفش الرياض - جدة',
    'سباك في الرياض',
  ]) {
    const wa = await whatsapp(text, ops, { tasks: [] }, quoting('', 'نقل', { publicQuery }))
    assert.deepEqual(wa.quotes, [], publicQuery)
    assert.match(wa.reply, /أي مدينة/, publicQuery)
  }
  for (const values of [{ route: 'الرياض - جدة' }, { trip: 'من الرياض إلى جدة' }] as Record<
    string,
    string
  >[]) {
    const wa = await whatsapp(text, [create('نقل عفش', values)], { tasks: [] })
    assert.deepEqual(wa.after[0]?.constraints, {}, JSON.stringify(values))
  }
  const named = await whatsapp(text, [create('نقل عفش من الرياض إلى جدة', {})], { tasks: [] })
  assert.equal(named.after[0]?.goal, 'نقل عفش')
})

test('synonyms of cities, fields and services', async () => {
  await made(
    'أبي أنقل أثاث من مكة المكرمة للطايف',
    [create('نقل عفش', { origin: 'Makkah', destination: 'Taif' })],
    [{ origin: 'Makkah', destination: 'Taif' }],
  )
  await gapped(
    'أبي أنقل أثاث من مكة المكرمة للطايف',
    [create('نقل عفش', { pickup: 'Taif', dropoff: 'Makkah' })],
    [{}],
    /من أي مدينة.*إلى أي مدينة/,
    /Taif|Makkah/,
  )
  await made('أبي سطحة، سيارتي تعطلت في جدة', [create('سطحة', { from: 'جدة' })], [{ from: 'جدة' }])
  for (const [thing, goal] of [
    ['الحنفية', 'سباك'],
    ['السيفون', 'سباك'],
    ['الأفياش', 'كهربائي'],
  ] as const)
    await made(
      `أبي أنقل عفش من جدة للرياض بكرة، و${thing} خربانة بالدمام اليوم`,
      [move('جدة', 'الرياض', TOMORROW), sink('الدمام', TODAY, goal)],
      [
        { from: 'جدة', to: 'الرياض', date: TOMORROW },
        { city: 'الدمام', date: TODAY },
      ],
    )
})

test('a detail that could belong to either request is the only one asked about', async () => {
  const { wa } = await gapped(
    'أبي أنقل عفش من جدة للرياض، والمغسلة تسرب اليوم',
    [move('جدة', 'الرياض', TODAY), sink('الرياض', TODAY)],
    [{ from: 'جدة', to: 'الرياض' }, { date: TODAY }],
    /نقل عفش»: أي يوم؟\n«سباك»: أي مدينة؟$/,
    /2026-12/,
  )
  assert.doesNotMatch(wa.reply, /من أي|إلى أي/)
  // A request the words never name takes what is left over
  await made(
    'أبي أنقل عفش من جدة للرياض بكرة، وعندي مشكلة بالحمام بالدمام اليوم',
    [move('جدة', 'الرياض', TOMORROW), sink('الدمام', TODAY, 'صيانة منزلية')],
    [
      { from: 'جدة', to: 'الرياض', date: TOMORROW },
      { city: 'الدمام', date: TODAY },
    ],
  )
})

const saved = (): Task[] =>
  evalContext('self').tasks.map((t, i) => ({
    ...t,
    goal: i ? 'سباك' : 'نقل عفش',
    constraints: (i
      ? { city: 'الدمام', date: TODAY }
      : { from: 'جدة', to: 'الرياض', date: TOMORROW }) as Record<string, string>,
  }))

async function corrected(text: string, op: TaskOp, expected?: Record<string, string>) {
  const tasks = saved()
  const { wa, out } = await both_(text, [op], { tasks })
  for (const after of [wa.after, out.tasks]) {
    const target = tasks.find((t) => t.id === (op as { taskId: string }).taskId)!
    const got = after.find((t) => t.id === target.id)!
    assert.deepEqual(got.constraints, { ...target.constraints, ...expected }, text)
    assert.deepEqual(
      after.filter((t) => t.id !== target.id),
      tasks.filter((t) => t.id !== target.id),
      text,
    )
  }
  if (!expected) assert.deepEqual(wa.quotes, [], text)
}

test('a later message corrects one request, and only as written', async () => {
  const ends = (from: string, to: string) => set('t1', { from, to })
  for (const text of [
    'لا، العفش من الرياض إلى جدة',
    'No, move the furniture from Riyadh to Jeddah',
    'نہیں، سامان ریاض سے جدہ',
    'नहीं, सामान रियाद से जेद्दा',
    'না, মালামাল রিয়াদ থেকে জেদ্দায়',
  ]) {
    await corrected(text, ends('الرياض', 'جدة'), { from: 'الرياض', to: 'جدة' })
    await corrected(text, ends('جدة', 'الرياض'))
  }
  await corrected('غير وجهة العفش للدمام', set('t1', { to: 'الدمام' }), { to: 'الدمام' })
  await corrected('غير وجهة العفش للدمام', set('t1', { from: 'الدمام' }))
  await corrected('العفش من الدمام مو من جدة', set('t1', { from: 'الدمام' }), { from: 'الدمام' })
  await corrected('المغسلة في الخبر مو بالدمام', set('t2', { city: 'الخبر' }), { city: 'الخبر' })
  await corrected('المغسلة في الخبر مو بالدمام', set('t1', { to: 'الخبر' }))
  await corrected('the sink is in Khobar, not Dammam', set('t2', { city: 'الخبر' }), {
    city: 'الخبر',
  })
})

test('the answer to a question about one end completes only that end', async () => {
  const first = await gapped(
    'أبي أنقل عفش من جدة بكرة',
    [move('جدة', 'الدمام', TOMORROW)],
    [{ from: 'جدة', date: TOMORROW }],
    /إلى أي مدينة/,
    /الدمام/,
  )
  const tasks = first.wa.after
  const options = {
    tasks,
    history: [
      { role: 'user' as const, content: 'أبي أنقل عفش من جدة بكرة' },
      { role: 'assistant' as const, content: first.wa.reply },
    ],
  }
  for (const [answer, value] of [
    ['الرياض', 'الرياض'],
    ['للرياض', 'الرياض'],
  ] as const) {
    const wa = await whatsapp(answer, [set(tasks[0]!.id, { to: value })], options)
    assert.equal(wa.after[0]?.constraints.to, value, answer)
  }
  const turned = await whatsapp('الرياض', [set(tasks[0]!.id, { from: 'الرياض' })], options)
  assert.equal(turned.after[0]?.constraints.from, 'جدة')
})

test('everyday ways of saying where a trip starts and ends are not asked about', async () => {
  for (const text of [
    'عفشي بجدة وأبيه يوصل الرياض',
    'أنا من جدة وأبي أنقل عفشي للرياض',
    'العفش في جدة ودوه الرياض',
  ])
    await made(text, [create('نقل عفش', { from: 'جدة', to: 'الرياض' })], [{ from: 'جدة', to: 'الرياض' }])
  // Where the customer is says nothing about where the furniture goes
  await gapped(
    'أنا بالرياض وأبي أنقل عفشي من جدة',
    [create('نقل عفش', { from: 'جدة', to: 'الرياض' })],
    [{ from: 'جدة' }],
    /إلى أي مدينة/,
    /الرياض/,
  )
})

test('two requests with no «و» or comma between them are still told apart', async () => {
  for (const text of [
    'أبي أنقل عفش من جدة للرياض بكرة المغسلة تسرب بالدمام اليوم',
    'move furniture from Jeddah to Riyadh tomorrow the sink is leaking in Dammam today',
  ]) {
    await made(
      text,
      [move('جدة', 'الرياض', TOMORROW), sink('الدمام', TODAY)],
      [
        { from: 'جدة', to: 'الرياض', date: TOMORROW },
        { city: 'الدمام', date: TODAY },
      ],
    )
    await gapped(
      text,
      [move('جدة', 'الرياض', TOMORROW), sink('جدة', TOMORROW)],
      [{ from: 'جدة', to: 'الرياض', date: TOMORROW }, {}],
      /أي مدينة.*أي يوم|أي يوم.*أي مدينة/,
      /2026-12/,
    )
  }
})

test('a short correction about the route reaches the only request that has one', async () => {
  const ends = (from: string, to: string) => set('t1', { from, to })
  for (const text of [
    'لا العكس',
    'اقصد العكس في العفش',
    'No, the other way round',
    'الٹا کر دیں',
    'उल्टा कर दो',
    'উল্টো হবে',
  ]) {
    await corrected(text, ends('الرياض', 'جدة'), { from: 'الرياض', to: 'جدة' })
    await corrected(text, ends('الرياض', 'الدمام'))
    await corrected(text, set('t2', { city: 'جدة' }))
  }
  await corrected('خل وجهة العفش مكة بدل الرياض', set('t1', { to: 'مكة' }), { to: 'مكة' })
  await corrected('خل وجهة العفش مكة بدل الرياض', set('t1', { from: 'مكة' }))
  await corrected('الوجهة الدمام', set('t1', { to: 'الدمام' }), { to: 'الدمام' })
  await corrected('الوجهة الدمام', set('t1', { from: 'الدمام' }))
  await corrected('actually deliver to Dammam', set('t1', { to: 'الدمام' }), { to: 'الدمام' })
  await corrected('actually deliver to Dammam', set('t2', { city: 'الدمام' }))
  // Saying it is not the other way round changes nothing
  await corrected('لا تعكس، مو العكس', ends('الرياض', 'جدة'))
})

test('a quote that says the route as written is sent even when it names no service', async () => {
  const text = 'أبي أنقل عفش من جدة للرياض'
  for (const publicQuery of ['نقل من جدة للرياض', 'أسعار النقل من جدة إلى الرياض']) {
    const wa = await whatsapp(
      text,
      [move('جدة', 'الرياض', '')].map((op) => ({
        ...op,
        constraints: { from: 'جدة', to: 'الرياض' },
      })) as TaskOp[],
      { tasks: [] },
      quoting('', 'نقل', { publicQuery }),
    )
    assert.deepEqual(wa.quotes, [publicQuery], publicQuery)
  }
})

test('districts and addresses are not turned either', async () => {
  const hood = (from: string, to: string) => create('نقل عفش', { from, to }, 'm')
  for (const text of [
    'أبي أنقل عفش من حي النرجس لحي الملقا',
    'أبي أنقل عفشي من النرجس إلى الملقا',
    'عفشي في حي النرجس وأبيه يروح الملقا',
  ]) {
    await made(text, [hood('النرجس', 'الملقا')], [{ from: 'النرجس', to: 'الملقا' }])
    await gapped(
      text,
      [hood('الملقا', 'النرجس')],
      [{}],
      /من أي حي أو موقع؟.*إلى أي حي أو موقع؟/,
      /الملقا|النرجس/,
    )
  }
  // A place nobody wrote
  await gapped(
    'أبي أنقل عفش من حي النرجس',
    [hood('النرجس', 'العليا')],
    [{ from: 'النرجس' }],
    /إلى أي حي أو موقع/,
    /العليا/,
  )
  const text = 'أبي أنقل عفش من حي النرجس لحي الملقا'
  const good = await whatsapp(
    text,
    [hood('النرجس', 'الملقا')],
    { tasks: [] },
    quoting('', 'نقل', { publicQuery: 'نقل عفش من النرجس إلى الملقا' }),
  )
  assert.equal(good.quotes.length, 1)
  const bad = await whatsapp(
    text,
    [hood('النرجس', 'الملقا')],
    { tasks: [] },
    quoting('', 'نقل', { publicQuery: 'نقل عفش من الملقا إلى النرجس' }),
  )
  assert.deepEqual(bad.quotes, [])
  // A later change
  const tasks: Task[] = [{ ...saved()[0]!, constraints: { from: 'النرجس', to: 'الملقا' } }]
  for (const [message, change, expected] of [
    ['غير وجهة العفش لحي العليا', { to: 'العليا' }, { from: 'النرجس', to: 'العليا' }],
    ['غير وجهة العفش لحي العليا', { from: 'العليا' }, { from: 'النرجس', to: 'الملقا' }],
    ['العفش من الملقا إلى النرجس', { from: 'الملقا', to: 'النرجس' }, { from: 'الملقا', to: 'النرجس' }],
    ['العفش من الملقا إلى النرجس', { from: 'النرجس', to: 'الملقا' }, { from: 'النرجس', to: 'الملقا' }],
    ['لا العكس', { from: 'الملقا', to: 'النرجس' }, { from: 'الملقا', to: 'النرجس' }],
  ] as [string, Record<string, string>, Record<string, string>][]) {
    const { wa, out } = await both_(message, [set('t1', change)], { tasks })
    assert.deepEqual(wa.after[0]?.constraints, expected, `${message} ${JSON.stringify(change)}`)
    assert.deepEqual(out.tasks[0]?.constraints, expected, `${message} ${JSON.stringify(change)}`)
  }
})

test('the old router cannot send a turned route either, in five languages', async () => {
  for (const l of LANGUAGES) {
    for (const [publicQuery, sent] of [
      ['نقل عفش من جدة إلى الرياض', 1],
      ['نقل عفش من الرياض إلى جدة', 0],
    ] as const) {
      let calls = 0
      const quotes: string[] = []
      await assist(
        {
          key: 'fixture',
          model: 'test',
          search: false,
          tasks: true,
          network: true,
          onQuote: (summary) => (quotes.push(summary), 'PREVIEW'),
          intelligence: { tasks: [], onTasks: () => {}, onDeferred: () => {} },
        },
        [],
        l.text,
        (async () =>
          calls++
            ? message(
                route(
                  quoting('', 'نقل', { publicQuery, language: l.language }) as Record<string, string>,
                ),
              )
            : new Response('down', { status: 500 })) as typeof fetch,
      )
      assert.equal(quotes.length, sent, `${l.language} ${publicQuery}`)
    }
  }
})

// ---- TA-11: a district nobody wrote, and two services with nothing between them ----

const haul = (constraints: Record<string, string>, goal = 'نقل عفش') => create(goal, constraints, 'm')
const pipes = (constraints: Record<string, string>, goal = 'سباك') => create(goal, constraints, 's')
const JOINED = 'أبي نقل عفش من النرجس للملقا سباك بكرة في جدة'
const ENDS = { from: 'النرجس', to: 'الملقا' }
const PIPE = { city: 'جدة', date: TOMORROW }

/** What the guard lets through as a quote built from the model's text. */
async function quoted(text: string, publicQuery: string, options: Options = {}) {
  const wa = await whatsapp(text, [], { tasks: [], ...options }, quoting('', 'خدمة', { publicQuery }))
  return wa
}
const sent = async (text: string, publicQuery: string, options: Options = {}) =>
  assert.deepEqual(
    (await quoted(text, publicQuery, options)).quotes,
    [publicQuery],
    `${text} → ${publicQuery}`,
  )
async function held(
  text: string,
  publicQuery: string,
  invented: RegExp,
  options: Options = {},
  asks = /أي حي أو موقع|Which area|کون سا علاقہ|कौन सा इलाका|কোন এলাকা|أي مدينة|Which city/,
) {
  const wa = await quoted(text, publicQuery, options)
  assert.deepEqual(wa.quotes, [], `${text} → ${publicQuery} was sent`)
  assert.match(wa.reply, asks, publicQuery)
  assert.doesNotMatch(wa.reply, invented, `${publicQuery} repeated`)
}

test('the reported message: the move keeps its districts and borrows no city or day', async () => {
  for (const text of [JOINED, 'أبي سباك بكرة في جدة نقل عفش من النرجس للملقا']) {
    const order = text === JOINED
    const ops = (move: TaskOp, pipe: TaskOp) => (order ? [move, pipe] : [pipe, move])
    const both = (move: object, pipe: object) =>
      (order ? [move, pipe] : [pipe, move]) as Record<string, string>[]
    await made(text, ops(haul(ENDS), pipes(PIPE)), both(ENDS, PIPE))
    const { wa } = await gapped(
      text,
      ops(haul({ ...ENDS, ...PIPE }), pipes(PIPE)),
      both(ENDS, PIPE),
      /نقل عفش»: [^\n]*أي مدينة[^\n]*أي يوم/,
      /2026-12/,
    )
    assert.doesNotMatch(wa.reply, /سباك/)
    // and the plumber takes nothing of the move's
    await gapped(
      text,
      ops(haul(ENDS), pipes({ ...PIPE, district: 'النرجس' })),
      both(ENDS, PIPE),
      /سباك»: أي حي أو موقع/,
      /النرجس/,
    )
  }
})

test('two services with nothing between them share no location', async () => {
  for (const text of [
    'أبي نقل عفش سباك بكرة في جدة',
    'أبي نقل عفش من النرجس للملقا وسباك بكرة في جدة',
  ]) {
    const move = text.includes('النرجس') ? ENDS : {}
    await made(text, [haul(move), pipes(PIPE)], [move, PIPE])
    await gapped(
      text,
      [haul({ ...move, city: 'جدة' }), pipes(PIPE)],
      [move, PIPE],
      /نقل عفش»: أي مدينة/,
      /2026-12/,
    )
  }
  // Joined by «و» with nothing of its own, the city is still for both
  await made(
    'أبي فني مكيف وسباك بجدة',
    [tech({ city: 'جدة' }), pipes({ city: 'جدة' })],
    [{ city: 'جدة' }, { city: 'جدة' }],
  )
})

test('a quote for one of them carries nothing of the other', async () => {
  await sent(JOINED, 'نقل عفش من النرجس إلى الملقا')
  await sent(JOINED, 'سباك في جدة بكرة')
  await sent(JOINED, 'سباك في مدينة جدة غدا')
  await held(JOINED, 'نقل عفش من النرجس إلى الملقا في جدة', /جدة/)
  await held(JOINED, 'نقل عفش من النرجس إلى الملقا بكرة', /بكرة/, {}, /أي يوم/)
  await held(JOINED, 'سباك في حي النرجس بجدة', /النرجس/)
  await held(JOINED, 'سباك بالملقا في جدة', /الملقا/)
})

test('a quote never names a district the customer did not write', async () => {
  const text = 'أبي فني مكيف بجدة'
  await sent(text, 'صيانة مكيف في جدة')
  for (const invented of [
    'صيانة مكيف في حي الروضة بجدة',
    'صيانة مكيف بحي الروضة، جدة',
    'صيانة مكيف في الروضة بجدة',
    'صيانة مكيف بالروضة في جدة',
    'صيانة مكيف في جدة الروضة',
    'صيانة مكيف جدة - الروضة',
    'صيانة مكيف بجدة، الروضة',
    'صيانة مكيف، الروضة',
    'صيانة مكيف في جدة منطقة أبحر',
    'صيانة مكيف شارع التحلية جدة',
    'صيانة مكيف الصفا جدة',
    'AC repair in Jeddah, Al Rawdah district',
    'AC repair in Al Rawdah, Jeddah',
    'AC repair, Rawdah, Jeddah',
    'AC repair in the Rawdah area of Jeddah',
  ])
    await held(text, invented, /روضة|أبحر|التحلية|الصفا|Rawdah/)
  await held('أبي أنقل عفش من النرجس', 'نقل عفش من النرجس إلى العليا', /العليا/, {}, /إلى أي حي/)
  await held('أبي أنقل عفش', 'نقل عفش من الملقا', /الملقا/, {}, /من أي حي/)
})

test('a district the customer wrote, now or earlier, is quoted', async () => {
  await sent('أبي فني مكيف بحي الروضة في جدة', 'صيانة مكيف في حي الروضة بجدة')
  await sent('أبي فني مكيف بالروضة جدة', 'صيانة مكيف، الروضة، جدة')
  await sent('I need AC repair in Al Rawdah, Jeddah', 'AC repair in Al Rawdah district, Jeddah')
  await sent('أبي فني مكيف بحي أم الحمام بالرياض', 'صيانة مكيف في حي أم الحمام بالرياض')
  const asked: Turn[] = [
    { role: 'user', content: 'بيتي في حي الروضة' },
    { role: 'assistant', content: 'وش تحتاج؟' },
  ]
  await sent('أبي فني مكيف بجدة', 'صيانة مكيف في حي الروضة بجدة', { history: asked })
  const saved: Task[] = [
    { ...arabic()[1]!, goal: 'فني مكيف', constraints: { district: 'الروضة', city: 'جدة' } },
  ]
  await sent('ارسل طلب العرض', 'صيانة مكيف في حي الروضة بجدة', { tasks: saved })
  // Ordinary wording of a quote is not a place
  for (const [message, publicQuery] of [
    ['المكيف خربان في البيت بجدة', 'صيانة مكيف في المنزل بجدة'],
    ['أبي سباك بجدة بأسرع وقت', 'مطلوب سباك في جدة في أقرب وقت'],
    ['أبي تنظيف الشقة بالرياض، مستعجل', 'تنظيف شقة بالرياض، بشكل عاجل'],
    ['المغسلة تسرب في المطبخ بجدة', 'إصلاح تسريب المغسلة في المطبخ بجدة'],
    ['أبي أنقل عفش من البيت للمستودع بالرياض', 'نقل عفش من البيت إلى المستودع بالرياض'],
    ['I need a plumber in Jeddah', 'Plumber needed in Jeddah to fix a leak at home'],
    ['I need a plumber in Jeddah', 'Looking for a plumber in the city of Jeddah, urgent'],
    // «في» before a room or a thing is not a place, and «للمعاينة» is not where a trip ends
    ['أبي كهربائي بالرياض', 'كهربائي لتركيب إنارة في السقف بالرياض'],
    ['خزان الماء يسرب بالدمام', 'إصلاح تسريب في خزان المياه بالدمام'],
    ['أبي سباك بالرياض', 'مطلوب سباك في مدينة الرياض للمعاينة'],
    ['أبي ديكور بالرياض', 'تزيين المدخل بالورود في الرياض'],
    ['I need a painter in Jeddah', 'Painting of walls in the living room and bedroom in Jeddah'],
    ['I need a tow truck in Jeddah', 'Tow truck to take a broken down car to the workshop in Jeddah'],
  ] as const)
    await sent(message, publicQuery)
})

test('a new request is not named or saved with a district nobody wrote', async () => {
  const { wa } = await gapped(
    'أبي أنقل عفش من النرجس',
    [create('نقل عفش إلى حي العليا', { from: 'النرجس' }, 'm')],
    [{ from: 'النرجس' }],
    /أي حي أو موقع/,
    /العليا/,
  )
  assert.equal(wa.after.at(-1)?.goal, 'نقل عفش')
  await gapped(
    'أبي فني مكيف بجدة',
    [tech({ city: 'جدة', address: 'العليا' })],
    [{ city: 'جدة' }],
    /أي حي أو موقع/,
    /العليا/,
  )
})

test('a change beside another service takes none of its city or day', async () => {
  const tasks: Task[] = [{ ...saved()[0]!, constraints: { ...ENDS } }]
  const text = 'غير وجهة العفش لحي العليا سباك بكرة في جدة'
  const { wa, out } = await both_(text, [set('t1', { to: 'العليا' }), pipes(PIPE)], { tasks })
  for (const after of [wa.after, out.tasks]) {
    assert.equal(after[0]?.constraints.to, 'العليا')
    assert.deepEqual(fresh(tasks, after)[0]?.constraints, PIPE)
  }
  const borrowed = await both_(
    text,
    [set('t1', { to: 'العليا', city: 'جدة', date: TOMORROW }), pipes(PIPE)],
    { tasks },
  )
  for (const after of [borrowed.wa.after, borrowed.out.tasks])
    assert.deepEqual(after[0]?.constraints, ENDS)
})

const DIALECTS = [
  // Gulf, Najdi, Hijazi, Egyptian, Levantine, Yemeni, Maghrebi, then the other languages
  ['ar', 'أبغى أنقل عفشي من النرجس للملقا سباك باكر في جدة', 'النرجس', 'الملقا', 'جدة'],
  ['ar', 'ودي أنقل العفش من حي النرجس لحي الملقا سباك بكرا بجدة', 'النرجس', 'الملقا', 'جدة'],
  ['ar', 'أبغا أنقل عفش من الصفا للسلامة سباك بكرة بجدة', 'الصفا', 'السلامة', 'جدة'],
  ['ar', 'عايز أنقل عفش من المعادي للزمالك سباك بكرة في القاهرة', 'المعادي', 'الزمالك', 'القاهرة'],
  ['ar', 'بدي أنقل عفش من النرجس عالملقا سباك بكرا بجدة', 'النرجس', 'الملقا', 'جدة'],
  ['ar', 'أشتي أنقل عفش من النرجس إلى الملقا سباك بكرة في جدة', 'النرجس', 'الملقا', 'جدة'],
  ['ar', 'بغيت أنقل عفش من النرجس للملقا سباك غدا فجدة', 'النرجس', 'الملقا', 'جدة'],
  [
    'en',
    'I need to move furniture from Al Narjis to Al Malqa plumber tomorrow in Jeddah',
    'Al Narjis',
    'Al Malqa',
    'Jeddah',
  ],
  ['ur', 'مجھے النرجس سے الملقا سامان منتقل کرنا ہے پلمبر کل جدہ میں', 'النرجس', 'الملقا', 'جدہ'],
  ['hi', 'मुझे नरजिस से मलका सामान ले जाना है प्लंबर कल जेद्दा में', 'नरजिस', 'मलका', 'जेद्दा'],
  ['bn', 'আমার নার্জিস থেকে মালকা মালামাল নিতে হবে প্লাম্বার কাল জেদ্দায়', 'নার্জিস', 'মালকা', 'জেদ্দা'],
] as const

for (const [language, text, from, to, city] of DIALECTS)
  test(`${language}: services stay apart, ${text}`, async () => {
    const options = { language }
    const ends = { from, to }
    const pipe = { city, date: TOMORROW }
    await made(text, [haul(ends), pipes(pipe)], [ends, pipe], options)
    await gapped(
      text,
      [haul({ ...ends, city }), pipes(pipe)],
      [ends, pipe],
      /أي مدينة|Which city|کون سا شہر|कौन सा शहर|কোন শহর/,
      /2026-12/,
      options,
    )
  })

test('quote texts in five languages: written areas pass, others do not', async () => {
  for (const [language, message, good, bad] of [
    ['ar', 'أبي سباك بحي الروضة بجدة', 'سباك في حي الروضة بجدة', 'سباك في حي الصفا بجدة'],
    [
      'en',
      'I need a plumber in Al Rawdah, Jeddah',
      'Plumber in Al Rawdah, Jeddah',
      'Plumber in Al Safa, Jeddah',
    ],
    [
      'ur',
      'مجھے جدہ کے الروضہ علاقے میں پلمبر چاہیے',
      'جدہ کے الروضہ علاقے میں پلمبر',
      'جدہ کے الصفا علاقے میں پلمبر',
    ],
    ['hi', 'मुझे जेद्दा के रौदा इलाके में प्लंबर चाहिए', 'जेद्दा के रौदा इलाके में प्लंबर', 'जेद्दा के सफा इलाके में प्लंबर'],
    [
      'bn',
      'আমার জেদ্দার রাওদা এলাকায় প্লাম্বার দরকার',
      'জেদ্দা রাওদা এলাকায় প্লাম্বার',
      'জেদ্দা সাফা এলাকায় প্লাম্বার',
    ],
  ] as const) {
    await sent(message, good, { language })
    await held(message, bad, /الصفا|Safa|सफा|সাফা/, { language })
  }
})

// ---- TA-12: a place after «في» that nobody wrote, and a city said beside a fault ----

const AC = 'أبي فني مكيف بجدة'
/** The quote goes out, with exactly these words, and nothing is asked. */
async function goesAs(text: string, publicQuery: string, expected: string, options: Options = {}) {
  const wa = await quoted(text, publicQuery, options)
  assert.deepEqual(wa.quotes, [expected], `${text} → ${publicQuery}: ${wa.reply}`)
}
const turns = (...texts: string[]): Turn[] =>
  texts.flatMap((content) => [
    { role: 'user' as const, content },
    { role: 'assistant' as const, content: 'تمام' },
  ])

test('a place nobody wrote is left out of the quote, whatever it is called', async () => {
  // Made-up names: nothing here is in any list
  for (const [publicQuery, expected] of [
    ['صيانة مكيف في المعادي بجدة', 'صيانة مكيف بجدة'],
    ['صيانة مكيف في الزرقطون بجدة', 'صيانة مكيف بجدة'],
    ['صيانة مكيف في زرقطون الجديدة، جدة', 'صيانة مكيف في جدة'],
    ['صيانة مكيف بالزرقطون في جدة', 'صيانة مكيف في جدة'],
    ['صيانة مكيف في جدة داخل الزرقطون', 'صيانة مكيف في جدة'],
    ['صيانة مكيف عند دوار الزرقطون في جدة', 'صيانة مكيف في جدة'],
    ['صيانة مكيف في الزرقطون وتغيير الفلتر بجدة', 'صيانة مكيف وتغيير الفلتر بجدة'],
    ['صيانة مكيف في جدة بالقرب من مول الزرقطون', 'صيانة مكيف في جدة'],
    ['صيانة مكيف قريب من دوار الزرقطون بجدة', 'صيانة مكيف بجدة'],
    ['صيانة مكيف في الزرقطون قرب المدرسة بجدة', 'صيانة مكيف قرب المدرسة بجدة'],
    ['صيانة مكيف قرب مول الزرقطون، جدة', 'صيانة مكيف، جدة'],
  ] as const)
    await goesAs(AC, publicQuery, expected)
  await goesAs('I need AC repair in Jeddah', 'AC repair in Zarqatoon, Jeddah', 'AC repair in Jeddah')
  await goesAs(
    'I need AC repair in Jeddah',
    'AC repair in the Zarqatoon quarter in Jeddah',
    'AC repair in Jeddah',
  )
  await goesAs('مجھے جدہ میں پلمبر چاہیے', 'پلمبر جدہ کے زرقطون میں', 'پلمبر جدہ')
  await goesAs('मुझे जेद्दा में प्लंबर चाहिए', 'प्लंबर जेद्दा के ज़रकटून में', 'प्लंबर जेद्दा')
})

test('a place the customer wrote stays in the quote', async () => {
  for (const [message, publicQuery] of [
    ['أبي فني مكيف في المعادي بجدة', 'صيانة مكيف في المعادي بجدة'],
    ['أبي فني مكيف بالزرقطون جدة', 'صيانة مكيف في الزرقطون بجدة'],
    ['I need AC repair in Zarqatoon, Jeddah', 'AC repair in Zarqatoon, Jeddah'],
    [AC, 'صيانة مكيف في المنزل بجدة'],
    [AC, 'صيانة مكيف في أقرب وقت بجدة'],
    [AC, 'إصلاح تسريب في أنبوب المغسلة بجدة'],
    [AC, 'تنظيف مكيفات في جميع الغرف بجدة'],
  ] as const)
    await goesAs(message, publicQuery, publicQuery)
})

test('with no city written, a quote with a made-up place asks for the city only', async () => {
  await held('أبي فني مكيف', 'صيانة مكيف في الزرقطون', /الزرقطون/, {}, /أي مدينة/)
})

test('a fault said before the city does not unsay it', async () => {
  for (const [message, publicQuery] of [
    ['المكيف ما يبرد بجدة', 'صيانة مكيف في جدة'],
    ['المكيف ما يبرد بجدة', 'صيانة مكيف لا يبرد في جدة'],
    ['السيارة ما تشتغل وأنا بجدة', 'سطحة لنقل سيارة من موقع العميل في جدة'],
    ['المغسلة ما تصرف في جدة', 'سباك في جدة'],
    ['المكيف مو بارد بجدة', 'صيانة مكيف في جدة'],
    ['the AC is not cooling in Jeddah', 'AC repair in Jeddah'],
  ] as const)
    await goesAs(message, publicQuery, publicQuery)
  await goesAs('ارسل طلب العرض', 'صيانة مكيف في جدة', 'صيانة مكيف في جدة', {
    history: turns('المكيف ما يبرد بجدة'),
  })
  await made('المكيف ما يبرد بجدة', [tech({ city: 'جدة' })], [{ city: 'جدة' }])
})

test('a city that was turned down is still not used', async () => {
  for (const message of [
    'أبي فني مكيف مو في جدة',
    'ما أبيها في جدة، أبي فني مكيف',
    'أبي فني مكيف لا تخليها في جدة',
    'أبي فني مكيف، ما أنا ساكن في جدة',
    'لا ترسل فني مكيف لجدة',
    'I need AC repair, not in Jeddah',
    "I need AC repair but I don't want it in Jeddah",
    'أبي فني مكيف ماهو في جدة',
    'أبي فني مكيف ماني في جدة',
    'أبي فني مكيف، ما راح يكون في جدة',
    'أبي فني مكيف، مو أبغاه في جدة',
    'I need AC repair, I am no longer in Jeddah',
  ])
    await held(message, 'صيانة مكيف في جدة', /في جدة/, {}, /مدينة|Which city/)
})

test('after the city changes in a later message, nothing of the old one is carried', async () => {
  const before = turns('أبي فني مكيف في المعادي بجدة')
  await goesAs('لا، خلها في الدمام', 'صيانة مكيف في المعادي بالدمام', 'صيانة مكيف بالدمام', {
    history: before,
  })
  await goesAs('ارسل طلب العرض', 'صيانة مكيف في المعادي بالدمام', 'صيانة مكيف بالدمام', {
    history: [...before, ...turns('لا، خلها في الدمام')],
  })
  await held('لا، خلها في الدمام', 'صيانة مكيف في جدة', /جدة/, { history: before }, /أي مدينة/)
  await held('لا، خلها في الدمام', 'صيانة مكيف في حي الروضة بالدمام', /الروضة/, {
    history: turns('أبي فني مكيف بحي الروضة في جدة'),
  })
  // The same city again keeps what was said
  await goesAs('ايه بجدة', 'صيانة مكيف في المعادي بجدة', 'صيانة مكيف في المعادي بجدة', {
    history: before,
  })
})

test('one request never lends its place to the other', async () => {
  const tasks: Task[] = [
    { ...arabic()[0]!, goal: 'فني مكيف', constraints: { city: 'جدة', district: 'المعادي' } },
    { ...arabic()[1]!, goal: 'سباك', constraints: { city: 'الدمام' } },
  ]
  await goesAs('ارسل طلب السباك', 'سباك في المعادي بالدمام', 'سباك بالدمام', { tasks })
  await goesAs('ارسل طلب المكيف', 'صيانة مكيف في المعادي بجدة', 'صيانة مكيف في المعادي بجدة', {
    tasks,
  })
  await goesAs('أبي فني مكيف في المعادي بجدة سباك بالدمام', 'سباك في المعادي بالدمام', 'سباك بالدمام')
})

test('a new request is not named with a place nobody wrote after «في»', async () => {
  const op = tech({ city: 'جدة' }, 'صيانة مكيف في الزرقطون')
  const wa = await made(AC, [op], [{ city: 'جدة' }])
  assert.equal(wa.after.at(-1)?.goal, 'صيانة مكيف')
})
