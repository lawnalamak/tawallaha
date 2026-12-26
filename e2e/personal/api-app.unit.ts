import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { snapshotSchema, type Snapshot } from '../../shared/contracts/personal'
import { defaults, server, signIn, until, type Client, type Fake, type Server } from './api.harness'

const uid = () => crypto.randomUUID()

/** نموذج مزيف حتمي: يقرر من كلمات الرسالة. */
const model: NonNullable<Fake['model']> = (message, data) => {
  // الإلغاء أولًا: رسالته تذكر المكيف أيضًا.
  if (message.includes('ألغ'))
    return {
      intent: 'cancel',
      reply: 'تمام',
      taskOps: data.tasks[0] ? [{ op: 'cancel', taskId: data.tasks[0].id }] : [],
    }
  if (message.includes('مكيف'))
    return {
      reply: 'أي حي في جدة؟',
      taskOps: [{ op: 'create', ref: 'a', goal: 'صيانة مكيف في جدة', constraints: { city: 'جدة' } }],
    }
  if (message.includes('الصفا'))
    return {
      reply: 'تمام، حي الصفا.',
      taskOps: data.tasks[0]
        ? [{ op: 'update', taskId: data.tasks[0].id, constraints: { district: 'الصفا' } }]
        : [],
    }
  if (message.startsWith('ابحث'))
    return {
      role: 'search',
      reply: 'أبحث',
      publicQuery: 'محل تكييف في جدة',
      taskOps: [{ op: 'create', ref: 's', goal: 'البحث عن محل تكييف', constraints: {} }],
    }
  return { reply: 'أهلًا بك.' }
}

async function snapshot(c: Client) {
  const r = await c.get('/snapshot')
  assert.equal(r.status, 200, r.raw)
  return snapshotSchema.parse(r.json)
}
async function command(c: Client, input: Record<string, unknown>, expect = 200) {
  const r = await c.post('/commands', { id: uid(), ...input })
  assert.equal(r.status, expect, r.raw)
  return r.status === 200 ? snapshotSchema.parse(r.json) : (undefined as unknown as Snapshot)
}
const say = (c: Client, text: string, extra: object = {}) =>
  command(c, { type: 'message.send', text, attachments: [], ...extra })
const replies = (s: Snapshot) => s.messages.filter((m) => m.from !== 'me')
/** ينتظر حتى يكون لكل رسالة من المستخدم رد بعدها. */
const answered = (c: Client, count: number) =>
  until(
    () => snapshot(c),
    (s) => replies(s).length >= count,
  )

describe('المحادثة والطلبات', () => {
  let srv: Server
  before(async () => {
    srv = await server()
    srv.fake.model = model
  })
  after(() => srv.stop())

  test('رسالة تصير طلبًا ويرد عليها محرك تولاها نفسه', async () => {
    const { c } = await signIn(srv, 'chat@example.com')
    const id = uid()
    const sent = await command(c, {
      id,
      type: 'message.send',
      text: 'مكيفي خربان بجدة',
      attachments: [],
    })
    assert.equal(sent.messages[0].id, id)
    assert.equal(sent.messages[0].delivery, 'sent')
    const s = await answered(c, 1)
    assert.equal(replies(s)[0].text, 'أي حي في جدة؟')
    assert.equal(s.requests.length, 1)
    const [request] = s.requests
    assert.equal(request.title, 'صيانة مكيف في جدة')
    assert.equal(request.detail, 'مكيفي خربان بجدة')
    assert.equal(request.status, 'received')
    assert.deepEqual(
      request.events.map((e) => e.type),
      ['created', 'understood'],
    )
    assert.equal(s.messages[0].requestId, request.id)
    assert.equal(replies(s)[0].requestId, request.id)
    const asked = srv.fake.ai.at(-1)!.body
    assert.equal(asked.model, 'test-model')
    assert.equal(asked.store, false)

    await say(c, 'حي الصفا', { requestId: request.id })
    const after = await answered(c, 2)
    assert.equal(after.requests.length, 1)
    assert.ok(after.requests[0].events.some((e) => e.type === 'edited'))
    assert.ok(after.revision > s.revision)
  })

  test('الأمر نفسه لا يُنفذ مرتين', async () => {
    const { c } = await signIn(srv, 'twice@example.com')
    const body = { id: uid(), type: 'message.send', text: 'مرحبا', attachments: [] }
    await command(c, body)
    await command(c, body)
    const s = await answered(c, 1)
    await new Promise((r) => setTimeout(r, 300))
    assert.equal((await snapshot(c)).messages.length, 2)
    assert.equal(s.requests.length, 0, 'التحية ليست طلبًا')
  })

  test('أمر كُتب لحساب آخر يُرفض بـ409 دون تنفيذ، ولا يرى حساب بيانات غيره', async () => {
    const first = await signIn(srv, 'one@example.com')
    await say(first.c, 'مكيفي خربان')
    const mine = await answered(first.c, 1)
    const second = await signIn(srv, 'two@example.com')
    const other = await snapshot(second.c)
    assert.equal(other.messages.length, 0)
    assert.equal(other.requests.length, 0)

    second.c.use(first.account.id)
    await command(second.c, { type: 'message.send', text: 'x', attachments: [] }, 409)
    second.c.use(undefined)
    await command(second.c, { type: 'message.send', text: 'x', attachments: [] }, 409)
    second.c.use(second.account.id)
    assert.equal((await snapshot(second.c)).messages.length, 0)

    for (const input of [
      { type: 'request.cancel', requestId: mine.requests[0].id },
      { type: 'request.edit', requestId: mine.requests[0].id, detail: 'غيرت' },
      { type: 'message.report', messageId: replies(mine)[0].id, reason: 'wrong' },
    ])
      await command(second.c, input, 400)
    assert.equal((await snapshot(first.c)).requests[0].status, 'received')
  })

  test('إلغاء الحاجة بالمحادثة يلغي طلبها دون تعليمات واتساب', async () => {
    const { c } = await signIn(srv, 'cancel@example.com')
    await say(c, 'مكيفي خربان')
    await answered(c, 1)
    await say(c, 'ألغ طلب المكيف')
    const s = await answered(c, 2)
    assert.equal(s.requests[0].status, 'cancelled')
    assert.equal(s.requests[0].events.at(-1)!.type, 'cancelled')
    assert.ok(!replies(s).some((m) => /إلغاء الطلب»|ألغ التذكير/.test(m.text)), replies(s).at(-1)!.text)
  })

  test('البحث يعرض مصادره الحقيقية فقط', async () => {
    const { c } = await signIn(srv, 'search@example.com')
    await say(c, 'ابحث عن محل تكييف في جدة')
    const s = await answered(c, 1)
    assert.equal(s.results.length, 1)
    assert.equal(s.results[0].origin, 'web_search')
    assert.equal(s.results[0].source.url, 'https://example-ac.sa/safa')
    assert.equal(s.results[0].price, undefined)
    assert.equal(s.offers.length, 0)
    assert.equal(s.approvals.length, 0, 'لا موافقة تواصل بلا شبكة مزودين')
    assert.match(replies(s)[0].text, /https:\/\/example-ac\.sa\/safa/)
    assert.deepEqual(replies(s)[0].cards, [{ type: 'results', ref: s.requests[0].id }])
    assert.ok(s.requests[0].events.some((e) => e.type === 'providers_found'))
  })

  test('أوامر الطلب: تعديل وإيقاف واستئناف وحفظ وميزانية وإلغاء', async () => {
    const { c } = await signIn(srv, 'commands@example.com')
    await say(c, 'مكيفي خربان')
    const requestId = (await answered(c, 1)).requests[0].id
    let s = await command(c, { type: 'request.edit', requestId, detail: 'مكيفين بدل واحد' })
    assert.equal(s.requests[0].detail, 'مكيفين بدل واحد')
    s = await command(c, { type: 'request.pause', requestId })
    assert.equal(s.requests[0].status, 'paused')
    s = await command(c, { type: 'request.resume', requestId })
    assert.equal(s.requests[0].status, 'received')
    s = await command(c, { type: 'request.save', requestId, saved: true })
    assert.equal(s.requests[0].saved, true)
    s = await command(c, { type: 'request.budget', requestId, budget: 500 })
    assert.equal(s.requests[0].budget, 500)
    s = await command(c, { type: 'request.cancel', requestId })
    assert.equal(s.requests[0].status, 'cancelled')
    await command(c, { type: 'request.resume', requestId }, 400)
    await command(c, { type: 'approval.decide', approvalId: 'nope', approve: true }, 400)
    await command(c, { type: 'offer.action', offerId: 'nope', action: 'accept' }, 400)
    await command(c, { type: 'appointment.cancel', appointmentId: 'nope' }, 400)
    await command(c, { type: 'nonsense' }, 400)
  })

  test('الذاكرة لا تُحفظ إلا بعد تفعيلها، وتُستعمل في السياق ثم تُحذف', async () => {
    const { c } = await signIn(srv, 'memory@example.com')
    await command(c, { type: 'memory.upsert', category: 'city', value: 'جدة' }, 400)
    await command(c, { type: 'preferences.set', preferences: { memoryEnabled: true } })
    let s = await command(c, { type: 'memory.upsert', category: 'city', value: 'جدة' })
    assert.equal(s.memory[0].value, 'جدة')
    assert.equal(s.memory[0].source, 'stated')
    await say(c, 'مرحبا')
    await answered(c, 1)
    assert.match(JSON.stringify(srv.fake.ai.at(-1)!.body.input), /جدة/)
    s = await command(c, { type: 'memory.delete', itemId: s.memory[0].id })
    assert.equal(s.memory.length, 0)
  })

  test('الملف الشخصي والأجهزة والتقييم', async () => {
    const { c } = await signIn(srv, 'devices@example.com')
    const other = await signIn(srv, 'devices@example.com', srv.client()).catch(() => null)
    assert.equal(other, null, 'رمز ثانٍ خلال دقيقة مرفوض')
    let s = await command(c, { type: 'account.profile', name: 'سارة', city: 'جدة' })
    assert.equal(s.account?.name, 'سارة')
    s = await command(c, { type: 'rating.submit', stars: 5, comment: 'ممتاز' })
    s = await command(c, { type: 'session.revoke', sessionId: s.sessions[0].id }, 200).catch(() => s)
    assert.equal((await c.get('/snapshot')).status, 401, 'إنهاء جلسة هذا الجهاز يخرجه')
  })

  test('البلاغ يصل لصندوق المراجعة ولا يُقرأ بلا سر الإدارة', async () => {
    const { c, account } = await signIn(srv, 'report@example.com')
    await say(c, 'مرحبا')
    const s = await answered(c, 1)
    await command(c, { type: 'message.report', messageId: replies(s)[0].id, reason: 'offensive' })
    assert.equal((await srv.client().get('/internal/reports')).status, 404)
    assert.equal(account.id.length, 36)
  })

  test('حذف الحساب يمحو كل شيء، والدخول بعده حساب جديد فارغ', async () => {
    const { c, account } = await signIn(srv, 'bye@example.com')
    await say(c, 'مكيفي خربان')
    await answered(c, 1)
    const stolen = c.jar.get('tw_s')!
    assert.equal((await c.del('/account')).status, 204)
    assert.equal(c.jar.size, 0)
    c.jar.set('tw_s', stolen)
    assert.equal((await c.get('/snapshot')).status, 401)
    const again = await signIn(srv, 'bye@example.com')
    assert.notEqual(again.account.id, account.id)
    assert.equal((await snapshot(again.c)).messages.length, 0)
  })
})

describe('التذكيرات', () => {
  let srv: Server
  before(async () => (srv = await server()))
  after(() => srv.stop())

  test('تذكير الخادم يظهر في المحادثة وقت موعده مرة واحدة', async () => {
    const { c } = await signIn(srv, 'remind@example.com')
    const due = new Date(Date.now() + 1200).toISOString()
    let s = await command(c, {
      type: 'reminder.create',
      note: 'أتصل بالمحل',
      due,
      repeat: 'none',
      delivery: 'server',
    })
    assert.equal(s.reminders[0].state, 'scheduled')
    s = await until(
      () => snapshot(c),
      (v) => v.reminders[0].state === 'sent',
    )
    assert.equal(s.messages.length, 1)
    assert.match(s.messages[0].text, /أتصل بالمحل/)
    assert.equal(s.messages[0].from, 'system')
  })

  test('المتكرر ينتقل للموعد التالي، والملغي لا يُرسل، والماضي مرفوض', async () => {
    const { c } = await signIn(srv, 'repeat@example.com')
    const due = new Date(Date.now() + 1000).toISOString()
    await command(c, { type: 'reminder.create', note: 'يومي', due, repeat: 'daily', delivery: 'server' })
    let s = await command(c, {
      type: 'reminder.create',
      note: 'ملغي',
      due,
      repeat: 'none',
      delivery: 'server',
    })
    await command(c, { type: 'reminder.cancel', reminderId: s.reminders[1].id })
    s = await until(
      () => snapshot(c),
      (v) => v.messages.length > 0,
    )
    assert.equal(s.messages.length, 1)
    assert.equal(s.reminders[0].state, 'scheduled')
    assert.equal(Date.parse(s.reminders[0].due) - Date.parse(due), 86_400_000)
    await command(
      c,
      {
        type: 'reminder.create',
        note: 'x',
        due: '2020-01-01T00:00:00Z',
        repeat: 'none',
        delivery: 'server',
      },
      400,
    )
    s = await command(c, {
      type: 'reminder.create',
      note: 'تقويم',
      due: new Date(Date.now() + 86_400_000).toISOString(),
      repeat: 'none',
      delivery: 'calendar',
    })
    assert.equal(s.reminders.at(-1)!.delivery, 'calendar')
  })
})

describe('صدق المساعد وحدود الصرف', () => {
  test('عند تعطل النموذج تبقى الرسالة ويقال بوضوح إن شيئًا لم يُنفذ', async () => {
    const srv = await server()
    srv.fake.aiDown = true
    const { c } = await signIn(srv, 'down@example.com')
    await say(c, 'مكيفي خربان')
    const s = await answered(c, 1)
    assert.equal(s.messages.length, 2)
    assert.equal(replies(s)[0].from, 'system')
    assert.match(replies(s)[0].text, /ما نفذت/)
    assert.equal(s.requests.length, 0)
    await srv.stop()
  })

  test('بلا مفتاح ذكاء لا يدّعي ردًا', async () => {
    const { OPENAI_API_KEY: _, ...rest } = defaults
    const srv = await server(rest)
    const { c } = await signIn(srv, 'nokey@example.com')
    await say(c, 'مرحبا')
    const s = await answered(c, 1)
    assert.equal(replies(s)[0].from, 'system')
    assert.match(replies(s)[0].text, /غير مفعّل/)
    assert.equal(srv.fake.ai.length, 0)
    await srv.stop()
  })

  test('حد رسائل الساعة لكل حساب', async () => {
    const srv = await server({ ...defaults, MESSAGES_PER_HOUR: '3' })
    const { c } = await signIn(srv, 'many@example.com')
    for (let i = 0; i < 3; i++) await say(c, 'مرحبا ' + i)
    await command(c, { type: 'message.send', text: 'رابعة', attachments: [] }, 429)
    await srv.stop()
  })
})
