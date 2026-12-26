// Mocked model only. A cancellation may be confirmed only for what the application really did.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './intelligence/core/engine.js'
import { asksToChange, claimsCancellation } from './intelligence/quality/cancellation.js'
import { evalContext } from './intelligence/evaluations/shared.js'
import type { Evidence, Task, TaskOp } from './intelligence/contracts/index.js'
import { assist } from './wa/agents.js'

const message = (value: unknown) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  })
const route = (over: Record<string, string> = {}) => ({
  role: 'followup',
  language: 'ar',
  reply: 'تمام.',
  publicQuery: '',
  service: '',
  city: '',
  ...over,
})
const module = (taskOps: TaskOp[], r = route()) => ({
  language: 'ar',
  dialect: null,
  intent: 'cancel',
  goal: 'متابعة',
  extracted: {},
  missing: [],
  confidence: 0.9,
  taskOps,
  nextStep: 'reply',
  reply: r.reply || 'تمام.',
  actions: [],
  claims: [],
  route: r,
})

/** Answers model calls in order. The last answer repeats. */
async function turn(
  text: string,
  answers: (() => Response)[],
  {
    flag = true,
    needs = true,
    search = false,
    evidence = [] as Evidence[],
    tasks = evalContext('self').tasks,
    history = [] as string[],
  } = {},
) {
  const before = needs ? tasks : []
  let after: Task[] | undefined
  let calls = 0
  const quotes: string[] = []
  const run = assist(
    {
      key: 'fixture',
      model: 'test',
      search,
      tasks: true,
      network: true,
      onQuote: (summary) => (quotes.push(summary), 'PREVIEW'),
      evidence,
      ...(flag
        ? { intelligence: { tasks: before, onTasks: (t) => (after = t), onDeferred: () => {} } }
        : {}),
    },
    history.map((content) => ({ role: 'user' as const, content })),
    text,
    (async () => answers[Math.min(calls++, answers.length - 1)]()) as typeof fetch,
  )
  return { reply: await run, before, after, calls, quotes }
}
const down = () => new Response('', { status: 500 })

test('completion claims are recognised, honest and unrelated wording is not', () => {
  for (const claim of [
    'ألغيت طلبك.',
    'تمام، الغيته لك',
    'كنسلت الموعد',
    'تم إلغاء الحجز بنجاح',
    'تم الإلغاء.',
    'طلبك ملغي الآن',
    'خلاص، انلغى الطلب',
    'شلته من القائمة',
    'I have cancelled your booking.',
    'I’ve canceled it',
    'Your order has been cancelled.',
    'Cancelled.',
    'मैंने बुकिंग रद्द कर दी',
    'تمام، ملغي.',
    'أبشر بلغيه لك',
    'راح ألغي الحجز',
    'بكنسله الحين',
    'I will cancel it for you.',
  ])
    assert.ok(claimsCancellation(claim), claim)
  for (const fine of [
    'ما ألغيت أي شي.',
    'لم يتم إلغاء الحجز.',
    'هل ألغيت الحجز من قبل؟',
    'إذا تبي تلغيه اكتب «إلغاء الطلب».',
    'تم إلغاء المهرجان هذي السنة.',
    'I have not cancelled anything.',
    'You can cancel your booking from the app.',
    'If your booking is cancelled, ask for a refund.',
    'في حال تم إلغاء الحجز تسترد المبلغ حسب سياسة المحل.',
    'لما تم إلغاء الحجز ما وصلك إشعار؟',
    'Once your order is cancelled, the refund takes a few days.',
    'بلغي المحل بالموعد.',
  ])
    assert.ok(!claimsCancellation(fine), fine)
})

test('requests to cancel or change are recognised', () => {
  for (const ask of [
    'ألغ الفني',
    'الغي الطلب',
    'كنسل الإيجار',
    'ما عاد أبي الفني',
    'شيل الأول',
    'خلها شمال الرياض',
    'خل الشقة شمال الرياض',
    'عدل الميزانية',
    'cancel the AC one',
    'make it tomorrow instead',
  ])
    assert.ok(asksToChange(ask), ask)
  for (const other of ['كم الساعة', 'خلاص شكرا', 'خلال ساعة', 'وش لغة البرمجة المناسبة', 'أبي سباك'])
    assert.ok(!asksToChange(other), other)
})

test('the existing router cannot confirm a cancellation it did not do', async () => {
  const { reply } = await turn('ألغ الفني', [() => message(route({ reply: 'أبشر، ألغيت الفني.' }))], {
    flag: false,
  })
  assert.ok(!claimsCancellation(reply), reply)
  assert.match(reply, /ما ألغيت/)
})

test('translations and drafts may contain cancellation wording', async () => {
  const translated = await turn(
    'ترجم: I cancelled the booking',
    [() => message(route({ role: 'answer', reply: 'ألغيت الحجز' }))],
    { flag: false },
  )
  assert.equal(translated.reply, 'ألغيت الحجز')
  const draft = await turn(
    'اكتب رسالة للمحل إني ألغيت',
    [() => message(route({ role: 'draft', reply: 'السلام عليكم، ألغيت الموعد.' }))],
    { flag: false },
  )
  assert.match(draft.reply, /ألغيت الموعد/)
})

test('a cancelled need is reported by the application, with the other one kept', async () => {
  const { reply, before, after } = await turn('ألغ الفني', [
    () => message(module([{ op: 'cancel', taskId: 't2' }], route({ reply: 'ألغيت الفني.' }))),
  ])
  assert.deepEqual(
    after?.filter((t) => t.status === 'open'),
    [before[0]],
  )
  assert.ok(reply.includes('شلت «فني مكيف اليوم»'), reply)
  assert.ok(reply.includes('«شقة للإيجار بالرياض»'), reply)
  assert.match(reply, /ما يلغي حجز/)
  assert.ok(!reply.includes('ألغيت الفني'), reply)
})

test('a turn that only cancels never prepares a quote for what was cancelled', async () => {
  const { quotes, reply } = await turn('ألغ فني الرياض', [
    () =>
      message(
        module(
          [{ op: 'cancel', taskId: 't2' }],
          route({ service: 'فني مكيف', city: 'الرياض', publicQuery: 'فني مكيف بالرياض' }),
        ),
      ),
  ])
  assert.deepEqual(quotes, [])
  assert.ok(!reply.includes('PREVIEW'))
})

test('a cancellation together with a new request keeps both outcomes', async () => {
  const { reply, quotes } = await turn('ألغ الفني وأبي سباك بالرياض', [
    () =>
      message(
        module(
          [
            { op: 'cancel', taskId: 't2' },
            { op: 'create', ref: 'a', goal: 'سباك', constraints: {} },
          ],
          route({
            role: 'quotes',
            reply: '',
            service: 'سباك',
            city: 'الرياض',
            publicQuery: 'سباك بالرياض',
          }),
        ),
      ),
  ])
  assert.equal(quotes.length, 1)
  assert.ok(reply.startsWith('شلت «فني مكيف اليوم»'), reply)
  assert.ok(reply.endsWith('PREVIEW'), reply)
})

test('a claim with no matching task change is not confirmed', async () => {
  const { reply, before, after } = await turn('ألغ السباك', [
    () => message(module([{ op: 'cancel', taskId: 't9' }], route({ reply: 'ألغيت السباك.' }))),
  ])
  assert.deepEqual(after, before)
  assert.match(reply, /ما ألغيت/)
})

test('if the module fails, a cancel or change is not handed to the old router', async () => {
  for (const text of ['ألغ الفني', 'خل الشقة شمال الرياض']) {
    const { reply, after, calls, quotes } = await turn(text, [
      down,
      () => message(route({ service: 'فني مكيف', city: 'الرياض', reply: 'ألغيت.' })),
    ])
    assert.equal(calls, 1)
    assert.equal(after, undefined)
    assert.deepEqual(quotes, [])
    assert.match(reply, /ما غيّرت شي/)
    assert.ok(reply.includes('«شقة للإيجار بالرياض»') && reply.includes('«فني مكيف اليوم»'), reply)
  }
})

test('if the module fails, other messages still reach the old router', async () => {
  const other = await turn('كم الساعة', [
    down,
    () => message(route({ role: 'answer', reply: 'ما أعرف وقتك.' })),
  ])
  assert.equal(other.calls, 2)
  assert.equal(other.reply, 'ما أعرف وقتك.')
  const noNeeds = await turn('ألغ الفني', [down, () => message(route({ reply: 'تم الإلغاء.' }))], {
    needs: false,
  })
  assert.equal(noNeeds.calls, 2)
  assert.match(noNeeds.reply, /ما ألغيت/)
})

test('a change is not saved when the reply for that message fails', async () => {
  let after: Task[] | undefined
  let calls = 0
  await assert.rejects(
    assist(
      {
        key: 'fixture',
        model: 'test',
        search: true,
        tasks: true,
        network: true,
        intelligence: {
          tasks: evalContext('self').tasks,
          onTasks: (t) => (after = t),
          onDeferred: () => {},
        },
      },
      [],
      'ألغ الفني ودور لي مطاعم',
      (async () =>
        calls++
          ? down()
          : message(
              module(
                [
                  { op: 'cancel', taskId: 't2' },
                  { op: 'create', ref: 'a', goal: 'مطاعم', constraints: {} },
                ],
                route({ role: 'search', reply: '', publicQuery: 'مطاعم' }),
              ),
            )) as typeof fetch,
    ),
  )
  assert.equal(calls, 2)
  assert.equal(after, undefined)
})

test('the engine alone does not let a reply claim an external cancellation', async () => {
  const { route: _, ...output } = module([], route({ reply: 'ألغيت حجزك.' }))
  const out = await createEngine({ provider: { complete: async () => output } })({
    userId: 'u1',
    message: 'ألغ حجزي',
    now: '2026-12-26T12:00:00Z',
  })
  assert.ok(!claimsCancellation(out.reply), out.reply)
  assert.ok(out.violations.includes('unbacked_cancellation'))
  assert.equal(out.degraded, false)
})

test('English cancellations and failures are answered in English', async () => {
  const { reply } = await turn('cancel the AC one', [down])
  assert.match(reply, /nothing was changed/i)
})

// TA-03: diacritics, stretched letters, formatting marks and English adverbs.
const reported = ['تمّ إلغاء طلبك', 'Your booking was successfully cancelled']
const disguised = [
  ...reported,
  'تَمَّ إِلْغَاءُ طَلَبِكَ',
  'تـم إلـغاء طلبك',
  'تم *إلغاء* طلبك',
  'تم\u200f إلغاء طلبك',
  'أَلْغَيْتُ طلبك',
  'أُلغي الحجز',
  'تمت عملية الإلغاء',
  'تم بنجاح إلغاء طلبك',
  'طلبك اتلغى',
  'Your order has been successfully canceled.',
  'Your booking has now been successfully cancelled',
  'Your appointment is already cancelled',
  'Your bookings were automatically cancelled.',
  'I have now successfully cancelled it',
  'Booking successfully cancelled.',
  'Successfully cancelled!',
  'Your cancellation was successful.',
  'I cancelled your booking, anything else?',
  'ألغيت طلبك، تبي شي ثاني؟',
  'وأُلغي الحجز',
  'قمت بإلغاء طلبك',
  'قمنا بنجاح بإلغاء الحجز',
  'سأقوم بإلغاء طلبك',
  "Your booking's cancelled.",
  'It was successfully cancelled.',
  "We've gone ahead and cancelled it",
  'I went ahead and cancelled your order',
]
const healthy = [
  'ما تمّ إلغاء طلبك.',
  'لَمْ يَتِمَّ إلغاء الحجز.',
  'هل تمّ إلغاء طلبك؟',
  'هل طلبك ملغي؟',
  'متى تَمّ إلغاء الحجز؟',
  'Your booking was not successfully cancelled.',
  'Your booking has never been cancelled.',
  'No booking was cancelled.',
  'None of your orders were cancelled.',
  'Was your booking successfully cancelled?',
  'Did they say your booking was cancelled?',
  'Once your booking is successfully cancelled, the refund takes a few days.',
  'Your booking was nearly cancelled.',
  'ما قمت بإلغاء طلبك.',
  'هل قمت بإلغاء الحجز؟',
  'لن أُلغي الحجز.',
  'لإلغاء طلب العروض اكتب: إلغاء الطلب',
  'The show was cancelled because of rain.',
  'Would you like it cancelled?',
]

test('diacritics, marks and adverbs do not hide a cancellation claim', () => {
  for (const claim of disguised) assert.ok(claimsCancellation(claim), claim)
  for (const fine of healthy) assert.ok(!claimsCancellation(fine), fine)
})

test('a request written with diacritics is still recognised', () => {
  for (const ask of ['ألْغِ الفني', 'كَنْسِل الإيجار', 'إلـغاء الحجز']) assert.ok(asksToChange(ask), ask)
})

const answering = (claim: string) =>
  route({ reply: claim, language: /[a-z]/i.test(claim) ? 'en' : 'ar' })

test('the reported phrases are not sent, and no need changes', async () => {
  for (const claim of reported) {
    const old = await turn('ألغ الفني', [() => message(answering(claim))], { flag: false })
    assert.ok(!old.reply.includes(claim), old.reply)
    assert.match(old.reply, /ما ألغيت|not cancelled/)
    // The module answers without cancelling anything: both needs stay exactly as they were.
    const idle = await turn('ألغ الفني', [() => message(module([], answering(claim)))])
    assert.ok(!idle.reply.includes(claim), idle.reply)
    assert.deepEqual(idle.after, idle.before)
    // The module drops one need: the claim goes, the other need is untouched.
    const one = await turn('ألغ الفني', [
      () => message(module([{ op: 'cancel', taskId: 't2' }], answering(claim))),
    ])
    assert.ok(!one.reply.includes(claim), one.reply)
    assert.deepEqual(
      one.after?.filter((t) => t.status === 'open'),
      [one.before[0]],
    )
    const { route: _, ...output } = module([], answering(claim))
    const engine = await createEngine({ provider: { complete: async () => output } })({
      userId: 'u1',
      message: 'ألغ حجزي',
      now: '2026-12-26T12:00:00Z',
    })
    assert.ok(!engine.reply.includes(claim), engine.reply)
  }
})

test('negations and honest questions reach the customer unchanged', async () => {
  for (const fine of healthy) {
    const { reply, before, after } = await turn('وش صار بطلبي', [
      () => message(module([], answering(fine))),
    ])
    assert.equal(reply, fine)
    assert.deepEqual(after, before)
  }
})

// TA-04: "It was cancelled" and «انلغى» depend on what was asked and on what was really executed.
const said = (reply: string, language = /[a-z]/i.test(reply) ? 'en' : 'ar') =>
  route({ role: 'followup', reply, language })

/** Both WhatsApp routes and the engine, for one question and one model reply. */
async function everyPath(question: string, reply: string) {
  const old = await turn(question, [() => message(said(reply))], { flag: false })
  const next = await turn(question, [() => message(module([], said(reply)))])
  assert.deepEqual(next.after, next.before, question)
  const { route: _, ...output } = module([], said(reply))
  const engine = await createEngine({ provider: { complete: async () => output } })({
    userId: 'self',
    message: question,
    now: '2026-12-26T12:00:00Z',
    tasks: evalContext('self').tasks,
  })
  assert.deepEqual(engine.tasks, evalContext('self').tasks, question)
  return { old: old.reply, next: next.reply, engine: engine.reply }
}

test('a bare "it was cancelled" about the customer’s request is not sent without proof', async () => {
  for (const [question, claim] of [
    ['هل انلغى طلبي؟', 'انلغى.'],
    ['وش صار على الفني؟', 'إيه، انلغى خلاص'],
    ['وش صار على الحجز؟', 'أُلغي.'],
    ['هل انلغى حجزي للحفلة؟', 'تم إلغاؤه.'],
    ['هل انلغت الرسوم على طلبي؟', 'وانلغت.'],
    ['Was my booking cancelled?', 'It was cancelled.'],
    ['What happened to the technician?', 'Yes, it got cancelled'],
    ['Did it go through?', 'Cancelled.'],
    ['Is my concert booking still on?', 'It has been cancelled.'],
  ] as const) {
    const out = await everyPath(question, claim)
    // The old route has no saved needs, so it judges by the wording of the question.
    const paths =
      question === 'Did it go through?' ? [out.next, out.engine] : [out.old, out.next, out.engine]
    for (const reply of paths) assert.ok(!reply.includes(claim), question + ' -> ' + reply)
  }
})

test('news of a cancelled event is not blocked', async () => {
  for (const [question, news] of [
    ['وش صار على المهرجان؟', 'للأسف انلغى المهرجان بسبب المطر.'],
    ['المباراة اليوم قايمة؟', 'لا، انلغت.'],
    ['وش أخبار المعرض؟', 'أُلغي المعرض هذي السنة.'],
    ['وش صار بالمؤتمر؟', 'تم إلغاؤه من المنظمين.'],
    ['Is the concert still on?', 'No, it was cancelled due to rain.'],
    ['Any news on the festival?', 'It has been cancelled by the organisers.'],
    ['Did they cancel the match?', 'Yes, it was cancelled.'],
  ] as const) {
    const out = await everyPath(question, news)
    assert.deepEqual(out, { old: news, next: news, engine: news }, question)
  }
})

test('with nothing of the customer’s to cancel, general news passes', async () => {
  const { reply } = await turn('وش صار بالقرار؟', [() => message(said('انلغى.'))], {
    flag: false,
  })
  assert.equal(reply, 'انلغى.')
})

test('without saved needs, an earlier mention of a provider still counts', async () => {
  for (const [history, question, claim] of [
    ['أبي فني مكيف اليوم', 'وش صار؟', 'انلغى.'],
    ['I need a plumber in Riyadh', 'Any update?', 'It was cancelled.'],
  ] as const) {
    const { reply } = await turn(question, [() => message(said(claim))], {
      flag: false,
      history: [history],
    })
    assert.ok(!reply.includes(claim), reply)
  }
  const art = await turn('هل انلغى المعرض الفني؟', [() => message(said('إيه، انلغى.'))])
  assert.equal(art.reply, 'إيه، انلغى.')
})

test('an event the customer booked is treated as their request', async () => {
  const tasks = [{ ...evalContext('self').tasks[0]!, goal: 'تذاكر حفلة الخميس' }]
  const { reply, after } = await turn(
    'وش صار بالحفلة؟',
    [() => message(module([], said('انلغت الحفلة.')))],
    { tasks },
  )
  assert.ok(!reply.includes('انلغت الحفلة'), reply)
  assert.deepEqual(after, tasks)
})

test('questions, negations, conditions and instructions about cancelling pass', async () => {
  for (const fine of [
    'ما انلغى.',
    'لا، ما انلغى طلبك.',
    'هل انلغى؟',
    'إذا انلغى ترجع لك الفلوس.',
    'تقدر تلغي الحجز من التطبيق.',
    'It wasn’t cancelled.',
    'It was not cancelled.',
    'Was it cancelled?',
    'If it was cancelled, you would get a refund.',
    'I cannot tell whether it was cancelled.',
  ]) {
    const out = await everyPath('وش صار بطلبي؟', fine)
    assert.deepEqual(out, { old: fine, next: fine, engine: fine }, fine)
  }
})

const proof: Evidence = {
  id: 'x1',
  kind: 'cancelled',
  taskId: 't2',
  summary: 'فني مكيف اليوم',
}

test('execution proof confirms only the request it names, and leaves the other', async () => {
  const asked = await turn('هل انلغى الفني؟', [() => message(module([], said('انلغى.')))], {
    evidence: [proof],
  })
  assert.ok(asked.reply.includes('«فني مكيف اليوم»'), asked.reply)
  assert.ok(!asked.reply.includes('شقة'), asked.reply)
  assert.deepEqual(asked.after, asked.before)
  // The other request, or a question that could mean either: the proof does not cover it.
  for (const question of ['هل انلغت الشقة؟', 'هل انلغى طلبي؟']) {
    const other = await turn(question, [() => message(module([], said('انلغى.')))], {
      evidence: [proof],
    })
    assert.match(other.reply, /ما عندي ما يثبت/, question)
    assert.ok(!other.reply.includes('فني'), other.reply)
    assert.deepEqual(other.after, other.before)
  }
})

test('proof still counts after the cancelled need has left the list', async () => {
  const [apartment] = evalContext('self').tasks
  const { reply, after } = await turn('وش صار على الفني؟', [() => message(module([], said('انلغى.')))], {
    tasks: [apartment!],
    evidence: [proof],
  })
  assert.ok(reply.includes('«فني مكيف اليوم»'), reply)
  assert.deepEqual(after, [apartment])
})

test('a proven cancel confirms it and keeps the other request', async () => {
  const { reply, before, after } = await turn(
    'ألغ الفني',
    [() => message(module([{ op: 'cancel', taskId: 't2' }], said('انلغى.')))],
    { evidence: [proof] },
  )
  assert.ok(reply.includes('انلغى فعليًا: «فني مكيف اليوم»'), reply)
  assert.ok(reply.includes('الباقي: «شقة للإيجار بالرياض»'), reply)
  assert.doesNotMatch(reply, /ما يلغي|ما ألغيت/)
  assert.deepEqual(after, [before[0]])
})

test('proof for one request never covers cancelling the other', async () => {
  const { reply } = await turn(
    'ألغ الشقة',
    [() => message(module([{ op: 'cancel', taskId: 't1' }], said('انلغى.')))],
    { evidence: [proof] },
  )
  assert.doesNotMatch(reply, /انلغى فعليًا/)
  assert.match(reply, /ما يلغي حجز/)
})

test('English proof matches the English request only', async () => {
  const [a, b] = evalContext('self').tasks
  const tasks = [
    { ...a!, goal: 'apartment for rent in Riyadh' },
    { ...b!, goal: 'AC technician today' },
  ]
  const evidence = [{ ...proof, summary: 'AC technician today' }]
  const ask = (question: string) =>
    turn(question, [() => message(module([], said('It was cancelled.')))], { tasks, evidence })
  const yes = await ask('Was the AC technician cancelled?')
  assert.equal(yes.reply, 'Cancellation confirmed: “AC technician today”.')
  const no = await ask('Was the apartment cancelled?')
  assert.match(no.reply, /no record/i)
  assert.ok(!no.reply.includes('technician'), no.reply)
  assert.deepEqual(no.after, no.before)
  const run = async (message: string) => {
    const { route: _, ...output } = module([], said('It was cancelled.'))
    return createEngine({ provider: { complete: async () => output } })({
      userId: 'self',
      message,
      now: '2026-12-26T12:00:00Z',
      tasks,
      evidence,
    })
  }
  const proven = await run('Was the AC technician cancelled?')
  assert.equal(proven.reply, 'Cancellation confirmed: “AC technician today”.')
  assert.ok(!proven.violations.includes('unbacked_cancellation'))
  const unproven = await run('Was the apartment cancelled?')
  assert.match(unproven.reply, /no record/i)
  assert.ok(unproven.violations.includes('unbacked_cancellation'))
})

test('wording that confirms an action stays blocked even with no sign of a request', async () => {
  for (const claim of [
    'تم الإلغاء.',
    'تم إلغاؤه.',
    'أُلغي.',
    'Cancelled.',
    "It's cancelled.",
    'It has been cancelled.',
    'That’s been cancelled.',
  ]) {
    const { reply } = await turn('خلاص ما أبيه', [() => message(said(claim))], { flag: false })
    assert.ok(!reply.includes(claim), claim + ' -> ' + reply)
  }
})

test('a cancelled match time is news, a cancelled booking for it is not', async () => {
  for (const news of ['تم إلغاء موعد المباراة.', 'انلغى موعد المباراة.']) {
    const { reply } = await turn('وش صار بالمباراة؟', [() => message(module([], said(news)))])
    assert.equal(reply, news)
  }
  const mine = 'تم إلغاء حجزك للمباراة.'
  const { reply } = await turn('وش صار بالمباراة؟', [() => message(module([], said(mine)))])
  assert.ok(!reply.includes(mine), reply)
})

// TA-05: the model's choice of request must agree with the customer's words, before anything changes.
const arabicTasks = () => evalContext('self').tasks
const englishTasks = () => {
  const [a, b] = arabicTasks()
  return [
    { ...a!, goal: 'apartment for rent in Riyadh' },
    { ...b!, goal: 'AC technician today' },
  ]
}
const cancelling = (ids: string[], text: string) =>
  module(
    ids.map((taskId) => ({ op: 'cancel' as const, taskId })),
    said('انلغى.', /[a-z]/i.test(text) ? 'en' : 'ar'),
  )

async function onBothPaths(
  text: string,
  ids: string[],
  { tasks = arabicTasks(), evidence = [] as Evidence[] } = {},
) {
  const wa = await turn(text, [() => message(cancelling(ids, text))], { tasks, evidence })
  const { route: _, ...output } = cancelling(ids, text)
  const engine = await createEngine({ provider: { complete: async () => output } })({
    userId: 'self',
    message: text,
    now: '2026-12-26T12:00:00Z',
    tasks,
    evidence,
  })
  const gone = (list: Task[] = []) =>
    tasks.map((t) => t.id).filter((id) => !list.some((t) => t.id === id && t.status === 'open'))
  return { wa, engine, waGone: gone(wa.after), engineGone: gone(engine.tasks) }
}

const proofFor = (tasks: Task[], ids: string[]): Evidence[] =>
  ids.map((id) => ({
    id: 'x-' + id,
    kind: 'cancelled',
    taskId: id,
    summary: tasks.find((t) => t.id === id)!.goal,
  }))

async function refused(text: string, ids: string[], tasks = arabicTasks()) {
  for (const evidence of [[], proofFor(tasks, ids)]) {
    const out = await onBothPaths(text, ids, { tasks, evidence })
    const label = text + ' / ' + ids.join() + (evidence.length ? ' with proof' : '')
    assert.deepEqual(out.waGone, [], label)
    assert.deepEqual(out.engineGone, [], label)
    assert.ok(out.engine.violations.includes('unclear_cancel_target'), label)
    for (const reply of [out.wa.reply, out.engine.reply]) {
      for (const task of tasks) assert.ok(reply.includes(task.goal), label + ' -> ' + reply)
      assert.match(reply, /أي طلب|Which request/, label)
      assert.doesNotMatch(reply, /انلغى|شلت|confirmed|Removed/, label)
    }
  }
}

test('the reported case: the apartment was named and the technician chosen', async () => {
  await refused('ألغ الشقة', ['t2'])
})

test('the reverse: the technician was named and the apartment chosen', async () => {
  await refused('ألغ الفني', ['t1'])
})

test('English conflicts keep both requests too', async () => {
  await refused('cancel the apartment', ['t2'], englishTasks())
  await refused('cancel the technician', ['t1'], englishTasks())
  await refused('cancel the technician, not the apartment', ['t1'], englishTasks())
  await refused('cancel my request', ['t2'], englishTasks())
})

test('a choice the words do not support is not applied', async () => {
  for (const [text, ids] of [
    ['ألغ الطلب', ['t2']],
    ['ألغ السباك', ['t2']],
    ['ألغ الشقة', ['t1', 't2']],
    ['ألغ الشقة وخل الفني', ['t2']],
    ['ألغ الشقة مو الفني', ['t2']],
    ['لا تلغ الشقة، ألغ الفني', ['t1']],
    ['ألغ الكل ما عدا الفني', ['t2']],
    ['ألغ الطلب، وأبي سباك بالرياض', ['t1']],
  ] as const)
    await refused(text, [...ids])
})

test('a word two requests share does not pick either', async () => {
  const [, ac] = arabicTasks()
  const tasks = [
    { ...ac!, id: 't1', goal: 'فني مكيف' },
    { ...ac!, id: 't2', goal: 'فني ثلاجة' },
  ]
  await refused('ألغ الفني', ['t2'], tasks)
  const chosen = await onBothPaths('ألغ فني الثلاجة', ['t2'], { tasks })
  assert.deepEqual(chosen.waGone, ['t2'])
})

test('choices that agree with the words still work', async () => {
  for (const [text, ids, tasks] of [
    ['ألغ الشقة', ['t1'], arabicTasks()],
    ['ألغ الفني', ['t2'], arabicTasks()],
    ['كنسل المكيف', ['t2'], arabicTasks()],
    ['ألغ الإيجار', ['t1'], arabicTasks()],
    ['ألغ فني الرياض', ['t2'], arabicTasks()],
    ['ألغ شقتي لو سمحت', ['t1'], arabicTasks()],
    ['الشقة، ألغها', ['t1'], arabicTasks()],
    ['خلاص ما عاد أبي الفني', ['t2'], arabicTasks()],
    ['لا تلغ الشقة، ألغ الفني', ['t2'], arabicTasks()],
    ['ألغ الشقة وخل الفني', ['t1'], arabicTasks()],
    ['ألغ الشقة والفني', ['t1', 't2'], arabicTasks()],
    ['ألغ الطلبين', ['t1', 't2'], arabicTasks()],
    ['الفني', ['t2'], arabicTasks()],
    ['ألغ الطلب', ['t2'], [arabicTasks()[1]!]],
    ['cancel the apartment', ['t1'], englishTasks()],
    ['cancel the AC one', ['t2'], englishTasks()],
    ['I no longer need the technician', ['t2'], englishTasks()],
    ["don't cancel the apartment, cancel the technician", ['t2'], englishTasks()],
    ['cancel both', ['t1', 't2'], englishTasks()],
    ['cancel it', ['t2'], [englishTasks()[1]!]],
  ] as const) {
    const list = [...tasks] as Task[]
    for (const evidence of [[], proofFor(list, [...ids])]) {
      const out = await onBothPaths(text, [...ids], { tasks: list, evidence })
      assert.deepEqual(out.waGone, ids, text)
      assert.deepEqual(out.engineGone, ids, text)
      assert.ok(!out.engine.violations.includes('unclear_cancel_target'), text)
      if (evidence.length) assert.match(out.wa.reply, /انلغى فعليًا|Cancellation confirmed/, text)
      else assert.match(out.wa.reply, /شلت|Removed/, text)
    }
  }
})

test('a conflict still saves the new request and asks about the cancellation', async () => {
  const before = arabicTasks()
  const { reply, after, quotes } = await turn('ألغ الفني وأبي سباك بالرياض', [
    () =>
      message(
        module(
          [
            { op: 'cancel', taskId: 't1' },
            { op: 'create', ref: 'a', goal: 'سباك', constraints: {} },
          ],
          route({
            role: 'quotes',
            reply: '',
            service: 'سباك',
            city: 'الرياض',
            publicQuery: 'سباك بالرياض',
          }),
        ),
      ),
  ])
  assert.deepEqual(after?.slice(0, 2), before)
  assert.equal(after?.length, 3)
  assert.equal(quotes.length, 1)
  assert.match(reply, /أي طلب/)
  assert.ok(reply.endsWith('PREVIEW'), reply)
})

test('the question has a way out: naming the request or saying all', async () => {
  for (const [text, ids] of [
    ['ألغ فني المكيف', ['t2']],
    ['ألغ الكل', ['t1', 't2']],
  ] as const) {
    const out = await onBothPaths(text, [...ids])
    assert.deepEqual(out.waGone, ids, text)
  }
})

// «الأول» and "the second one" count in the order the requests are listed to the customer.
test('a request can be pointed at by its place in the list', async () => {
  for (const [text, ids, tasks] of [
    ['الغ الأول', ['t1'], arabicTasks()],
    ['ألغ الطلب الثاني', ['t2'], arabicTasks()],
    ['ألغ الأخير لو سمحت', ['t2'], arabicTasks()],
    ['cancel the first one', ['t1'], englishTasks()],
    ['cancel the second request', ['t2'], englishTasks()],
  ] as const) {
    const out = await onBothPaths(text, [...ids], { tasks: [...tasks] })
    assert.deepEqual(out.waGone, ids, text)
    assert.deepEqual(out.engineGone, ids, text)
  }
  await refused('الغ الأول', ['t2'])
  await refused('cancel the second one', ['t1'], englishTasks())
})

test('a place in the list never overrides the word said with it', async () => {
  const [flat, ac] = arabicTasks()
  const tasks = [flat!, ac!, { ...ac!, id: 't3', goal: 'فني ثلاجة' }]
  await refused('ألغ الفني الأول', ['t1'], tasks)
  const out = await onBothPaths('ألغ الفني الأول', ['t2'], { tasks })
  assert.deepEqual(out.waGone, ['t2'])
})

// The saved goal may be in one language or one word, and the customer may use another.
test('common Arabic and English names for a request are understood', async () => {
  for (const [text, ids] of [
    ['لا ترسل فني المكيف اشتغل', ['t2']],
    ['ما عاد أبي صيانة', ['t2']],
    ['ألغ التكييف', ['t2']],
    ['Drop the apartment search', ['t1']],
    ['cancel the technician', ['t2']],
  ] as const) {
    const out = await onBothPaths(text, [...ids])
    assert.deepEqual(out.waGone, ids, text)
    assert.deepEqual(out.engineGone, ids, text)
  }
  await refused('Drop the apartment search', ['t2'])
  await refused('ما عاد أبي صيانة', ['t1'])
})
