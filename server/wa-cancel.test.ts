// Mocked model only. A cancellation may be confirmed only for what the application really did.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEngine } from './intelligence/core/engine.js'
import { asksToChange, claimsCancellation } from './intelligence/quality/cancellation.js'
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
  { flag = true, needs = true, search = false } = {},
) {
  const before = needs ? evalContext('self').tasks : []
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
      ...(flag
        ? { intelligence: { tasks: before, onTasks: (t) => (after = t), onDeferred: () => {} } }
        : {}),
    },
    [],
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
