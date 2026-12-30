/**
 * رسالة داخل الطلب الأول: ماذا يتغير في الطلب الثاني، وماذا يصل لنموذج المسار الاحتياطي.
 * بيانات اصطناعية ونموذج مزيف. انظر
 * docs/portals/personal/CONTEXT_ISOLATION.md.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { settle } from '../../server/personal/chat'
import { claimsCancellation } from '../../server/intelligence/quality/cancellation'
import type { Storage } from '../../server/personal/env'
import type { Job, State } from '../../server/personal/state'
import type { Request } from '../../shared/contracts/personal'
import { server, signIn, type Client, type ModelAnswer, type Server } from './api.harness'
import { snapshot, turn, type Turn } from './context.harness'

process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false'

const A = 'ALFA'
const B = 'BRAVO'
const goal = (mark: string) => 'طلب ' + mark

type Task = { id: string; goal: string; status: string; constraints: Record<string, unknown> }
/** ما يقترحه النموذج على المهام في الدور القادم. */
let ops: (tasks: Task[]) => unknown[] = () => []
/** ما يقوله النموذج عما فعل. لا يسمّي إلا مهمة وصلته. */
let says: (tasks: Task[]) => string = () => 'تمام'
/** يجعل مخرج محرك الفهم غير صالح (استجابة 200 لا تطابق العقد). */
let invalid = false

function model(message: string, data: { tasks: Task[] }): Partial<ModelAnswer> {
  if (invalid) return { intent: 'not-an-intent' }
  const created = /^جديد (\w+)/.exec(message)
  return {
    reply: created ? 'تمام' : says(data.tasks),
    taskOps: created
      ? [{ op: 'create', ref: 'n', goal: goal(created[1]), constraints: {} }]
      : ops(data.tasks),
  }
}

/** هل يقول الرد إن تغييرًا تم؟ النفي («ما ألغيت») ليس ادّعاء. */
const claims = (text: string) => claimsCancellation(text) || /عدّلت|تم التعديل/.test(text)
const replied = (text: string) => ({
  'الرد يدّعي النجاح': claims(text),
  'الرد يسمّي الآخر': text.includes(goal(B)),
})
const silent = { 'الرد يدّعي النجاح': false, 'الرد يسمّي الآخر': false }

type Pair = { a: Request; b: Request }

/** حساب جديد فيه طلبان. */
async function account(srv: Server, email: string) {
  const { c } = await signIn(srv, email)
  await turn(srv, c, 'جديد ' + A)
  await turn(srv, c, 'جديد ' + B)
  return { c, ...(await stored(c)) }
}
async function stored(c: Client): Promise<Pair> {
  const { requests } = await snapshot(c)
  const find = (mark: string) => requests.find((r) => r.title === goal(mark))!
  return { a: find(A), b: find(B) }
}
/** المهام المخزنة بتفاصيلها: تُقرأ من داخل كل طلب، فالمحادثة العامة لا ترسل التفاصيل. */
async function tasks(srv: Server, c: Client) {
  ops = () => []
  says = () => 'تمام'
  const found: Task[] = []
  for (const request of (await snapshot(c)).requests) {
    const probe = await turn(srv, c, 'فحص الحالة', request.id)
    assert.equal(probe.data.length, 1, 'لم يُستدع النموذج في رسالة الفحص')
    found.push(...(probe.data[0].tasks as Task[]))
  }
  return found
}
const of = (list: Task[], mark: string) => list.find((t) => t.goal === goal(mark))
const types = (r: Request) => r.events.map((e) => e.type)

type Change = {
  /** الحالة المخزنة قبل الرسالة وبعدها: الطلبان، والمهام. */
  before: Pair & { tasks: Task[] }
  after: Pair & { tasks: Task[] }
  turn: Turn
}

/** رسالة داخل الطلب الأول، والنموذج يعدّل أو يلغي مهمة `target` بمعرّفها (معرّف طلبها). */
async function change(srv: Server, email: string, op: 'update' | 'cancel', target: 'a' | 'b') {
  const { c, a, b } = await account(srv, email)
  const before = { a, b, tasks: await tasks(srv, c) }
  ops = () => [
    {
      op,
      taskId: { a, b }[target].id,
      ...(op === 'update' ? { constraints: { budget: '111' } } : {}),
    },
  ]
  const id = { a, b }[target].id
  says = (list) => {
    const known = list.find((t) => t.id === id)
    if (op === 'update') return known ? 'عدّلت «' + known.goal + '»' : 'تم التعديل'
    return known ? 'ألغيت «' + known.goal + '»' : 'تم الإلغاء'
  }
  const acted = await turn(srv, c, 'متابعة ' + A, a.id)
  const after = await stored(c)
  return { before, after: { ...after, tasks: await tasks(srv, c) }, turn: acted } as Change
}

describe('settle: رسالة داخل الطلب الأول', () => {
  let srv: Server
  const got = {} as Record<'ownUpdate' | 'ownCancel' | 'otherUpdate' | 'otherCancel', Change>

  before(async () => {
    srv = await server()
    srv.fake.model = model
    got.ownUpdate = await change(srv, 'own-update@example.com', 'update', 'a')
    got.ownCancel = await change(srv, 'own-cancel@example.com', 'cancel', 'a')
    got.otherUpdate = await change(srv, 'other-update@example.com', 'update', 'b')
    got.otherCancel = await change(srv, 'other-cancel@example.com', 'cancel', 'b')
  })
  after(() => srv.stop())

  test('القياس صالح: استُدعي النموذج مرة، والطلبان ومهمتاهما مخزنة قبل الرسالة', () => {
    for (const [name, x] of Object.entries(got)) {
      assert.equal(x.turn.bodies.length, 1, name)
      assert.equal(x.turn.data.length, 1, name)
      assert.equal(x.turn.reply.requestId, x.before.a.id, name)
      for (const r of [x.before.a, x.before.b]) assert.equal(r.status, 'received', name)
      assert.ok(of(x.before.tasks, A) && of(x.before.tasks, B), name)
    }
    assert.equal(of(got.otherUpdate.turn.data[0].tasks, B), undefined, 'أُرسلت مهمة الطلب الآخر')
  })

  test('ضابطة: تعديل الطلب نفسه يغيّره وحده', () => {
    const x = got.ownUpdate
    assert.deepEqual(types(x.after.a), [...types(x.before.a), 'edited'])
    assert.equal(of(x.after.tasks, A)!.constraints.budget, '111')
    assert.deepEqual(x.after.b, x.before.b)
    assert.deepEqual(of(x.after.tasks, B), of(x.before.tasks, B))
    // الادّعاء الصحيح يصل للمستخدم، فالقياس يرى الادّعاء حين يوجد.
    assert.ok(claims(x.turn.reply.text), x.turn.reply.text)
  })

  test('ضابطة: إلغاء الطلب نفسه يلغيه وحده', () => {
    const x = got.ownCancel
    assert.equal(x.after.a.status, 'cancelled')
    assert.equal(of(x.after.tasks, A), undefined)
    assert.deepEqual(x.after.b, x.before.b)
    assert.deepEqual(of(x.after.tasks, B), of(x.before.tasks, B))
    assert.ok(claims(x.turn.reply.text), x.turn.reply.text)
  })

  const second = (x: Change['before']) => ({
    حالة: x.b.status,
    أحداث: types(x.b),
    مهمة: of(x.tasks, B) ?? 'حُذفت',
  })

  /** التخزين والرد معًا: الرفض الصحيح لا يغيّر الآخر ولا يدّعي نجاحًا ولا يسمّيه. */
  const refused = ({ before, after, turn }: Change) => [
    { ...second(after), ...replied(turn.reply.text) },
    { ...second(before), ...silent },
  ]

  test('لا يُعدَّل الطلب الآخر، ولا يدّعي الرد تعديله', (t) => {
    t.diagnostic('رد داخل الأول: ' + got.otherUpdate.turn.reply.text)
    const [actual, expected] = refused(got.otherUpdate)
    assert.deepEqual(actual, expected)
  })

  test('لا يُلغى الطلب الآخر، ولا يدّعي الرد إلغاءه', (t) => {
    t.diagnostic('رد داخل الأول: ' + got.otherCancel.turn.reply.text)
    const [actual, expected] = refused(got.otherCancel)
    assert.deepEqual(actual, expected)
  })
})

/** العملية تُرفض في المحرك قبل settle(): معرّف مهمة لم يُرسل له. */
describe('رفض التعديل قبل settle()', () => {
  let srv: Server
  type Run = { before: Pair; after: Pair; turn: Turn }
  const got = {} as Record<'unknown' | 'mixed' | 'noOp', Run>
  const update = (taskId: string) => ({ op: 'update', taskId, constraints: { budget: '111' } })

  before(async () => {
    srv = await server()
    srv.fake.model = model
    const run = async (email: string, reply: string, proposed: (a: string) => unknown[]) => {
      ops = () => []
      says = () => 'تمام'
      const { c, a, b } = await account(srv, email)
      ops = () => proposed(a.id)
      says = () => reply
      const acted = await turn(srv, c, 'متابعة ' + A, a.id)
      return { before: { a, b }, after: await stored(c), turn: acted }
    }
    got.unknown = await run('unknown@example.com', 'تم التعديل', () => [update('no-such-task')])
    got.mixed = await run('mixed@example.com', 'عدّلت الطلبين', (a) => [
      update(a),
      update('no-such-task'),
    ])
    got.noOp = await run('no-op@example.com', 'تم التعديل', () => [])
  })
  after(() => srv.stop())

  test('القياس صالح: مخرج المحرك مقبول، والمرفوض لم يُخزَّن، والصحيح خُزِّن', () => {
    for (const [name, x] of Object.entries(got)) {
      assert.deepEqual(
        x.turn.bodies.map((body) => body.text.format.name),
        ['respond'],
        name,
      )
      assert.deepEqual(x.after.b, x.before.b, name)
    }
    assert.deepEqual(got.unknown.after, got.unknown.before)
    assert.deepEqual(got.noOp.after, got.noOp.before)
    assert.deepEqual(types(got.mixed.after.a), [...types(got.mixed.before.a), 'edited'])
  })

  test('عملية مرفوضة: الرد لا يدّعي التعديل', () => {
    assert.deepEqual(replied(got.unknown.turn.reply.text), silent)
  })

  test('صحيح ومرفوض معًا: الرد يذكر ما تم وحده', () => {
    const { text } = got.mixed.turn.reply
    assert.deepEqual(
      { 'يذكر التعديل': claims(text), 'يدّعي الاثنين': text.includes('الطلبين') },
      { 'يذكر التعديل': true, 'يدّعي الاثنين': false },
    )
  })

  test('ادّعاء بلا عملية مقترحة لا يمر', () => {
    assert.deepEqual(replied(got.noOp.turn.reply.text), silent)
  })
})

describe('المسار الاحتياطي عند تعثر محرك الفهم', () => {
  let srv: Server
  type Run = { before: Pair; after: Pair; turn: Turn }
  const got = {} as Record<'badOutput' | 'serverError' | 'changeMessage' | 'changeDown', Run>
  let other: Turn

  before(async () => {
    srv = await server()
    srv.fake.model = model
    srv.fake.fallback = () => ({
      role: 'answer',
      reply: 'رد احتياطي',
      publicQuery: '',
      language: 'ar',
    })
    const run = async (email: string, text: string, fail: () => void) => {
      ops = () => []
      const { c, a, b } = await account(srv, email)
      fail()
      const acted = await turn(srv, c, text, a.id)
      invalid = srv.fake.engineDown = false
      return { before: { a, b }, after: await stored(c), turn: acted }
    }
    got.badOutput = await run('bad@example.com', 'متابعة ' + A, () => (invalid = true))
    got.serverError = await run('down@example.com', 'متابعة ' + A, () => {
      srv.fake.engineDown = true
    })
    got.changeMessage = await run('change@example.com', 'غيّر الموعد', () => (invalid = true))
    got.changeDown = await run('change-down@example.com', 'غيّر الموعد', () => {
      srv.fake.engineDown = true
    })

    const { c } = await signIn(srv, 'fallback-other@example.com')
    invalid = true
    other = await turn(srv, c, 'سؤال ZULU')
    invalid = false
  })
  after(() => srv.stop())

  const formats = (t: Turn) => t.bodies.map((body) => body.text.format.name)
  const asked = (t: Turn) => {
    assert.deepEqual(formats(t), ['respond', 'concierge'], 'لم يُستدع المسار الاحتياطي')
    return t.bodies[1]
  }

  test('تعطل المحرك يستدعي النموذج الاحتياطي برسالة المستخدم، ولا يغيّر الطلبين', () => {
    for (const run of [got.badOutput, got.serverError]) {
      assert.equal(asked(run.turn).input.at(-1).content, 'متابعة ' + A)
      assert.equal(run.turn.reply.text, 'رد احتياطي')
      assert.deepEqual(run.after, run.before)
    }
  })

  test('الاحتياطي لا يُرسل له أي هدف مهمة، ولا شيء من حساب آخر', () => {
    for (const run of [got.badOutput, got.serverError]) {
      const body = JSON.stringify(asked(run.turn))
      assert.ok(!body.includes(goal(A)) && !body.includes(goal(B)))
    }
    const body = JSON.stringify(asked(other))
    assert.ok(body.includes('ZULU'))
    assert.ok(!body.includes(A) && !body.includes(B))
  })

  test('سجل الطلب الآخر لا يصل للنموذج الاحتياطي', () => {
    const has = (run: Run) => JSON.stringify(asked(run.turn).input).includes(B)
    assert.deepEqual(
      { 'مخرج غير صالح': has(got.badOutput), 'خطأ خادم': has(got.serverError) },
      { 'مخرج غير صالح': false, 'خطأ خادم': false },
    )
  })

  test('رسالة تعديل عند تعثر المحرك: لا استدعاء احتياطي ولا تغيير', () => {
    const run = got.changeMessage
    assert.deepEqual(formats(run.turn), ['respond'])
    assert.ok(run.turn.reply.text.includes(goal(A)))
    assert.deepEqual(run.after, run.before)
  })

  test('رسالة تعديل مع خطأ الخادم: محاولتان للمحرك ثم تعذر، بلا احتياطي ولا تغيير', () => {
    const run = got.changeDown
    assert.deepEqual(formats(run.turn), ['respond', 'respond'])
    assert.equal(run.turn.reply.from, 'system')
    assert.ok(!run.turn.reply.text.includes(goal(B)))
    assert.deepEqual(run.after, run.before)
  })

  test('رد التعذر داخل الأول لا يسمّي طلبًا آخر', (t) => {
    t.diagnostic(got.changeMessage.turn.reply.text)
    assert.ok(!got.changeMessage.turn.reply.text.includes(goal(B)))
  })
})

/** settle() وحدها بمهمتين مُرسلتين، دون محرك ولا prepare(). */
describe('settle() معزولة', () => {
  const task = (id: string) => ({
    id,
    userId: 'self',
    goal: goal(id === 'a' ? A : B),
    status: 'open' as const,
    constraints: {},
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  async function run(reply: string, next: (tasks: ReturnType<typeof task>[]) => unknown[]) {
    const request = (id: string) =>
      ({ id, title: id, detail: id, status: 'received', events: [] }) as unknown as Request
    const state = {
      seq: 0,
      language: 'ar',
      results: [],
      requests: [request('a'), request('b')],
      tasks: [task('a'), task('b')],
    } as unknown as State
    const written: { text: string }[] = []
    const db = {
      put: async (_: string, value: { text: string }) => void written.push(value),
      list: async () => new Map(),
    } as unknown as Storage
    const sent = [task('a'), task('b')]
    const done = await settle(db, state, { id: 'm', text: 'x', requestId: 'a' } as Job, sent, {
      ok: true,
      reply,
      tasks: next(sent) as any,
      sources: [],
    })
    assert.ok(done && written.length === 1, 'لم تُطبَّق النتيجة')
    const b = state.requests.find((r) => r.id === 'b')!
    const kept = state.tasks.find((t) => t.id === 'b')
    return { status: b.status, events: types(b), task: kept, ...replied(written[0].text) }
  }
  const same = { status: 'received', events: [], task: task('b'), ...silent }

  test('ترفض تعديل مهمة طلب آخر، ولا يمر ادّعاء تعديلها', async () => {
    const got = await run('عدّلت «' + goal(B) + '»', ([a, b]) => [
      a,
      { ...b, constraints: { budget: '111' }, updatedAt: 'x' },
    ])
    assert.deepEqual(got, same)
  })

  test('ترفض إلغاء مهمة طلب آخر، ولا يمر ادّعاء إلغائها', async () => {
    assert.deepEqual(await run('ألغيت من طلباتك: «' + goal(B) + '»', ([a]) => [a]), same)
  })
})

test('settle() لا تكتب على مهمة لم تُرسل للنموذج', async () => {
  const task = (id: string) => ({
    id,
    userId: 'self',
    goal: id,
    status: 'open' as const,
    constraints: {},
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  const state = {
    seq: 0,
    language: 'ar',
    results: [],
    requests: [],
    tasks: [task('a'), task('b')],
  } as unknown as State
  const written: { text: string }[] = []
  const db = {
    put: async (_: string, value: { text: string }) => void written.push(value),
    list: async () => new Map(),
  } as unknown as Storage
  await settle(db, state, { id: 'm', text: 'x', requestId: 'a' } as Job, [task('a')], {
    ok: true,
    reply: 'تم التعديل',
    tasks: [task('a'), { ...task('b'), constraints: { budget: '111' }, updatedAt: 'x' }],
    sources: [],
  })
  assert.deepEqual(state.tasks, [task('a'), task('b')])
  assert.deepEqual(replied(written[0].text), silent)
})

/** مهمة ثانية تُضاف داخل طلب تبقى من سياقه، ولا تظهر في غيره. */
test('مهمة أُضيفت داخل طلب تبقى ضمنه', async () => {
  const srv = await server()
  try {
    srv.fake.model = model
    ops = () => []
    says = () => 'تمام'
    const { c, a, b } = await account(srv, 'sub-task@example.com')
    ops = () => [{ op: 'create', ref: 's', goal: 'مهمة CHARLIE', constraints: {} }]
    await turn(srv, c, 'متابعة ' + A, a.id)
    ops = () => []
    const goals = async (id: string) =>
      (await turn(srv, c, 'متابعة ' + A, id)).data[0].tasks.map((t: Task) => t.goal).sort()
    assert.deepEqual(await goals(a.id), [goal(A), 'مهمة CHARLIE'].sort())
    assert.deepEqual(await goals(b.id), [goal(B)])
  } finally {
    await srv.stop()
  }
})
