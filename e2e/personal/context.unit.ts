/**
 * ما يصل للنموذج فعلًا حين ينتقل المستخدم بين طلبين، ومع حسابين. بيانات اصطناعية ونموذج مزيف.
 * اختبارا `todo` يصفان المطلوب وهما يفشلان اليوم: انظر docs/portals/personal/CONTEXT_ISOLATION.md.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { snapshotSchema, type Snapshot } from '../../shared/contracts/personal'
import { prepare } from '../../server/personal/chat'
import type { Storage } from '../../server/personal/env'
import type { Job, State } from '../../server/personal/state'
import { server, signIn, until, type Client, type Fake, type Server } from './api.harness'

// Miniflare يجلب cf.json من الإنترنت ما لم يُطفأ ذلك.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false'

// علامة لكل طلب: ظهورها فيما أُرسل يدل على مصدره.
const A = 'ALFA'
const B = 'BRAVO'
const Z = 'ZULU'
const todo = 'خلل معروف: prepare() في server/personal/chat.ts لا يحصر السياق في requestId'

/** كل رسالة جديدة تحمل علامتها في الرد، ورسالة «جديد» تنشئ طلبًا يحمل العلامة. */
const model: NonNullable<Fake['model']> = (message) => {
  const mark = /ALFA|BRAVO|ZULU/.exec(message)![0]
  return {
    reply: 'رد النموذج ' + mark,
    taskOps: message.startsWith('جديد')
      ? [{ op: 'create', ref: 'n', goal: 'طلب ' + mark, constraints: {} }]
      : [],
  }
}

type Turn = {
  /** ما طلبه التطبيق من النموذج في هذا الدور، بنصه الكامل. */
  calls: string[]
  data: { message: string; history: unknown[]; tasks: unknown[] }[]
  reply: string
}

async function snapshot(c: Client): Promise<Snapshot> {
  const r = await c.get('/snapshot')
  assert.equal(r.status, 200, r.raw)
  return snapshotSchema.parse(r.json)
}

/** يرسل رسالة، وينتظر ردها، ويجمع ما أُرسل للنموذج أثناءها وحدها. */
async function turn(srv: Server, c: Client, text: string, requestId?: string): Promise<Turn> {
  const from = srv.fake.ai.length
  const id = crypto.randomUUID()
  const sent = await c.post('/commands', {
    id,
    type: 'message.send',
    text,
    attachments: [],
    ...(requestId ? { requestId } : {}),
  })
  assert.equal(sent.status, 200, sent.raw)
  const done = await until(
    () => snapshot(c),
    (s) => s.messages.some((m) => m.replyTo === id),
  )
  const calls = srv.fake.ai.slice(from).map((call) => JSON.stringify(call.body))
  const data = srv.fake.ai
    .slice(from)
    .map((call) => String(call.body.input))
    .filter((input) => input.includes('<data>\n'))
    .map((input) => JSON.parse(input.split('<data>\n')[1].split('\n</data>')[0]))
  return { calls, data, reply: done.messages.find((m) => m.replyTo === id)!.text }
}

/** هل وصلت العلامة في هذا الحقل؟ غياب الاستدعاء خطأ لا «لم تصل». */
function marks(turn: Turn, field: 'history' | 'tasks', mark: string) {
  assert.equal(turn.data.length, 1, 'لم يُستدع النموذج في هذا الدور')
  return JSON.stringify(turn.data[0][field]).includes(mark)
}

describe('ما يصل للنموذج: طلبان لحساب واحد وحساب ثانٍ', () => {
  let srv: Server
  const turns = {} as Record<'newA' | 'newB' | 'backA' | 'backB' | 'other' | 'again', Turn>
  let requestA = ''
  let requestB = ''

  before(async () => {
    srv = await server()
    srv.fake.model = model
    const { c: first } = await signIn(srv, 'context-a@example.com')
    turns.newA = await turn(srv, first, 'جديد ' + A)
    turns.newB = await turn(srv, first, 'جديد ' + B)
    const { requests } = await snapshot(first)
    requestA = requests.find((r) => r.title.includes(A))!.id
    requestB = requests.find((r) => r.title.includes(B))!.id
    turns.backA = await turn(srv, first, 'متابعة ' + A, requestA)
    turns.backB = await turn(srv, first, 'متابعة ' + B, requestB)

    const { c: second } = await signIn(srv, 'context-z@example.com')
    turns.other = await turn(srv, second, 'جديد ' + Z)
    turns.again = await turn(srv, first, 'بعد الحساب الثاني ' + A, requestA)
  })
  after(() => srv.stop())

  test('كل دور استدعى النموذج برسالته فعلًا، ووصل ردّه', (t) => {
    const expected = { newA: A, newB: B, backA: A, backB: B, other: Z, again: A }
    for (const [name, mark] of Object.entries(expected)) {
      const t = turns[name as keyof typeof expected]
      assert.equal(t.calls.length, 1, name + ': عدد استدعاءات النموذج')
      assert.equal(t.data.length, 1, name + ': حمولة الفهم')
      assert.match(t.data[0].message, new RegExp(mark), name)
      assert.equal(t.reply, 'رد النموذج ' + mark, name)
    }
    assert.notEqual(requestA, requestB)
    // للعلم لا للحكم: رسالة بدء طلب جديد (بلا requestId) قرارها تصميمي.
    t.diagnostic('رسالة الطلب الثاني حملت سجل الأول: ' + marks(turns.newB, 'history', A))
  })

  test('عند الرجوع للطلب الأول يصل سجله', () => {
    assert.ok(marks(turns.backA, 'history', A))
    assert.ok(marks(turns.backA, 'tasks', A))
  })

  test('حساب لا يصل لنموذجه شيء من حساب آخر، بالاتجاهين', () => {
    const [sentForZ] = turns.other.calls
    assert.ok(!sentForZ.includes(A) && !sentForZ.includes(B))
    assert.equal(turns.other.data[0].history.length, 1) // سياق التطبيق وحده
    assert.deepEqual(turns.other.data[0].tasks, [])
    assert.ok(!turns.again.calls[0].includes(Z))
  })

  test('رسالة داخل طلب لا تحمل سجل طلب آخر', { todo }, () => {
    assert.deepEqual(
      {
        'سجل الثاني وصل مع الأول': marks(turns.backA, 'history', B),
        'سجل الأول وصل مع الثاني': marks(turns.backB, 'history', A),
      },
      { 'سجل الثاني وصل مع الأول': false, 'سجل الأول وصل مع الثاني': false },
    )
  })

  test('رسالة داخل طلب لا تحمل مهمة طلب آخر', { todo }, () => {
    assert.deepEqual(
      {
        'مهمة الثاني وصلت مع الأول': marks(turns.backA, 'tasks', B),
        'مهمة الأول وصلت مع الثاني': marks(turns.backB, 'tasks', A),
      },
      { 'مهمة الثاني وصلت مع الأول': false, 'مهمة الأول وصلت مع الثاني': false },
    )
  })
})

/** موضع الخلل: ناتج prepare() وحده، قبل محرك الذكاء وبلا خادم. */
test('prepare() تحصر السجل والمهام في طلب الرسالة', { todo }, async () => {
  const stored = [
    { id: 'm1', from: 'me', text: A, requestId: 'a' },
    { id: 'm2', from: 'me', text: B, requestId: 'b' },
    { id: 'm3', from: 'me', text: 'متابعة', requestId: 'a' },
  ]
  const db = {
    list: async () => new Map(stored.map((m, i) => ['m:' + i, m]).reverse() as [string, unknown][]),
  } as unknown as Storage
  const state = {
    preferences: { memoryEnabled: false },
    memory: [],
    tasks: [
      { id: 'a', goal: A, status: 'open' },
      { id: 'b', goal: B, status: 'open' },
    ],
  } as unknown as State
  const input = await prepare(db, state, { id: 'm3', text: 'متابعة', requestId: 'a' } as Job)
  assert.deepEqual(
    { history: input.history.map((h) => h.content), tasks: input.tasks.map((t) => t.goal) },
    { history: [A], tasks: [A] },
  )
})
