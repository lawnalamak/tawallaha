// TA-06: a change reaches only the open request the customer's words point at. Mocked model only.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './intelligence/core/engine.js'
import { evalContext } from './intelligence/evaluations/shared.js'
import type { Task, TaskOp } from './intelligence/contracts/index.js'
import { assist } from './wa/agents.js'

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
    now: '2026-12-27T00:00:00Z',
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
