/**
 * ما يصل للنموذج فعلًا حين ينتقل المستخدم بين طلبين، ومع حسابين. بيانات اصطناعية ونموذج مزيف.
 * انظر docs/portals/personal/CONTEXT_ISOLATION.md.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { prepare } from '../../server/personal/chat'
import type { Storage } from '../../server/personal/env'
import type { Job, State } from '../../server/personal/state'
import { server, signIn, type Fake, type Server } from './api.harness'
import { snapshot, turn, type Turn } from './context.harness'

// Miniflare يجلب cf.json من الإنترنت ما لم يُطفأ ذلك.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false'

// علامة لكل طلب: ظهورها فيما أُرسل يدل على مصدره.
const A = 'ALFA'
const B = 'BRAVO'
const Z = 'ZULU'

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
      assert.equal(t.reply.text, 'رد النموذج ' + mark, name)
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

  test('رسالة داخل طلب لا تحمل سجل طلب آخر', () => {
    assert.deepEqual(
      {
        'سجل الثاني وصل مع الأول': marks(turns.backA, 'history', B),
        'سجل الأول وصل مع الثاني': marks(turns.backB, 'history', A),
      },
      { 'سجل الثاني وصل مع الأول': false, 'سجل الأول وصل مع الثاني': false },
    )
  })

  test('رسالة داخل طلب لا تحمل مهمة طلب آخر', () => {
    assert.deepEqual(
      {
        'مهمة الثاني وصلت مع الأول': marks(turns.backA, 'tasks', B),
        'مهمة الأول وصلت مع الثاني': marks(turns.backB, 'tasks', A),
      },
      { 'مهمة الثاني وصلت مع الأول': false, 'مهمة الأول وصلت مع الثاني': false },
    )
  })
})

describe('الرجوع لطلب قديم بعد أكثر من ٣٠ رسالة في طلب آخر', () => {
  let srv: Server
  let back: Turn
  let between = 0

  before(async () => {
    srv = await server()
    srv.fake.model = model
    const { c } = await signIn(srv, 'context-old@example.com')
    await turn(srv, c, 'جديد ' + A)
    await turn(srv, c, 'جديد ' + B)
    const { requests } = await snapshot(c)
    const id = (mark: string) => requests.find((r) => r.title.includes(mark))!.id
    for (let i = 1; i <= 31; i++) {
      const sent = await turn(srv, c, 'متابعة ' + B + ' ' + i, id(B))
      if (sent.reply.requestId === id(B)) between++
    }
    back = await turn(srv, c, 'رجوع ' + A, id(A))
  })
  after(() => srv.stop())

  test('القياس صالح: ٣١ رسالة رُبطت بالثاني، ثم استدعى الرجوعُ النموذجَ', () => {
    assert.equal(between, 31)
    assert.equal(back.data.length, 1, 'لم يُستدع النموذج عند الرجوع')
    assert.equal(back.data[0].message, 'رجوع ' + A)
    assert.equal(back.reply.text, 'رد النموذج ' + A)
  })

  test('يصل سياق الأول وحده: سجله ومهمته دون الثاني', () => {
    assert.deepEqual(
      {
        'سجل الأول': JSON.stringify(back.data[0].history).includes('جديد ' + A),
        'سجل الثاني': marks(back, 'history', B),
        'مهمة الأول': marks(back, 'tasks', A),
        'مهمة الثاني': marks(back, 'tasks', B),
      },
      { 'سجل الأول': true, 'سجل الثاني': false, 'مهمة الأول': true, 'مهمة الثاني': false },
    )
  })
})

/** ناتج prepare() وحده، قبل محرك الذكاء وبلا خادم. */
test('prepare() تحصر السجل والمهام في طلب الرسالة', async () => {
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

/** حد الرسائل في الدقيقة يمنع بلوغ هذا الطول عبر الواجهة، فيُقاس على تخزين Durable Object نفسه. */
test('القراءة على دفعات تصل لسياق أقدم من ١٢٨ رسالة على التخزين الحقيقي', async () => {
  const contents = `
    import { requestMessages } from './server/personal/records'
    export class Log {
      constructor(ctx) { this.db = ctx.storage }
      async fetch() {
        for (let i = 1; i <= 400; i++)
          await this.db.put('m:' + String(i).padStart(12, '0'), { id: i, requestId: i <= 40 ? 'a' : 'b' })
        const ids = async (r) => (await requestMessages(this.db, r, 30)).map((m) => m.id)
        return Response.json({ a: await ids('a'), b: await ids('b'), none: await ids('z') })
      }
    }
    export default { fetch: (request, env) => env.LOG.get(env.LOG.idFromName('x')).fetch(request) }
  `
  const out = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    format: 'esm',
    write: false,
  })
  const mf = new Miniflare({
    modules: true,
    script: out.outputFiles[0].text,
    durableObjects: { LOG: 'Log' },
    compatibilityDate: '2025-01-01',
  })
  try {
    const got: any = await (await mf.dispatchFetch('http://x/')).json()
    const range = (from: number) => Array.from({ length: 30 }, (_, i) => from + i)
    assert.deepEqual(got, { a: range(11), b: range(371), none: [] })
  } finally {
    await mf.dispose()
  }
})
