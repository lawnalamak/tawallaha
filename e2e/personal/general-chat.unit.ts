/** المحادثة العامة بعد طلبين: لا تعبر تفاصيلهما إلى طلب جديد، ولا يتغير طلب بمرجع غامض. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { server, signIn, type Client, type Fake, type Server } from './api.harness'
import { snapshot, turn } from './context.harness'

process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false'
const AC = 'صيانة مكيف'
const PIPE = 'سباك للمطبخ'
let srv: Server

const model: NonNullable<Fake['model']> = (message, data) => {
  const create = (goal: string, secret: string) => ({
    reply: 'أي حي؟',
    taskOps: [{ op: 'create', ref: 'n', goal, constraints: { secret } }],
  })
  // نموذج متهور: يلغي أول مهمة يراها، ليُثبت أن الخادم هو الحارس.
  if (message.includes('ألغ'))
    return {
      intent: 'cancel',
      reply: 'أبشر، ألغيته',
      taskOps: data.tasks[0] ? [{ op: 'cancel', taskId: data.tasks[0].id }] : [],
    }
  if (message === 'مكيفي خربان') return create(AC, 'SECRET-AC')
  if (message === 'أبي سباك') return create(PIPE, 'SECRET-PIPE')
  if (message.startsWith('ابحث'))
    return { role: 'search', reply: 'أبحث', publicQuery: 'محل في جدة', taskOps: [] }
  return { reply: 'تمام.' }
}

before(async () => {
  srv = await server()
  srv.fake.model = model
})
after(() => srv.stop())

/** السجل دون سطر السياق الثابت الذي يضيفه التطبيق. */
const past = (history: unknown[]) =>
  history.filter((h) => !JSON.stringify(h).includes('سياق من التطبيق'))

async function two(email: string) {
  const { c } = await signIn(srv, email)
  await turn(srv, c, 'مكيفي خربان')
  await turn(srv, c, 'أبي سباك')
  const all = (await snapshot(c)).requests
  const id = (title: string) => all.find((r) => r.title === title)!.id
  return { c, ac: id(AC), pipe: id(PIPE) }
}
const statuses = async (c: Client) =>
  Object.fromEntries((await snapshot(c)).requests.map((r) => [r.title, r.status]))

test('طلب جديد من العامة لا يصله سجل الطلبين ولا تفاصيلهما', async () => {
  const { c } = await signIn(srv, 'general-new@example.com')
  await turn(srv, c, 'مكيفي خربان')
  const second = await turn(srv, c, 'أبي سباك')
  const third = await turn(srv, c, 'أبي نجار للباب')
  for (const got of [second, third]) {
    assert.equal(got.data.length, 1)
    assert.deepEqual(past(got.data[0].history), [])
    assert.ok(!got.calls.join().includes('SECRET'))
  }
})

test('مرجع غامض: لا يُلغى شيء، ويُسأل أي طلب', async () => {
  const { c } = await two('general-vague@example.com')
  const before = await statuses(c)
  const got = await turn(srv, c, 'ألغ الطلب')
  assert.equal(got.data.length, 1)
  assert.deepEqual(past(got.data[0].history), [])
  assert.ok(got.reply.text.startsWith('أي طلب تقصد؟'), got.reply.text)
  assert.ok(got.reply.text.includes(AC) && got.reply.text.includes(PIPE))
  assert.deepEqual(await statuses(c), before)
})

test('تسمية الطلب: يصل سياقه وحده ويُلغى وحده، والرد يُربط به', async () => {
  const { c, ac } = await two('general-named@example.com')
  const got = await turn(srv, c, 'ألغ طلب السباك')
  assert.deepEqual(
    got.data[0].tasks.map((t) => t.goal),
    [PIPE],
  )
  assert.ok(got.calls.join().includes('SECRET-PIPE') && !got.calls.join().includes('SECRET-AC'))
  assert.equal((await statuses(c))[PIPE], 'cancelled')
  assert.equal((await statuses(c))[AC], 'received')
  assert.notEqual(got.reply.requestId, ac)
  assert.ok(got.reply.requestId)
})

test('الرد على رسالة من طلب إشارة صريحة إليه', async () => {
  const { c, ac } = await two('general-reply@example.com')
  const target = (await snapshot(c)).messages.find((m) => m.requestId === ac)!
  const id = crypto.randomUUID()
  const sent = await c.post('/commands', {
    id,
    type: 'message.send',
    text: 'ألغ',
    attachments: [],
    replyTo: target.id,
  })
  assert.equal(sent.status, 200, sent.raw)
  for (let i = 0; i < 100; i++) {
    if ((await snapshot(c)).messages.some((m) => m.replyTo === id && m.from !== 'me')) break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.equal((await statuses(c))[AC], 'cancelled')
  assert.equal((await statuses(c))[PIPE], 'received')
})

test('طلب وحيد: الجواب القصير على سؤاله يبقى في سياقه، والحاجة الجديدة لا', async () => {
  const { c } = await signIn(srv, 'general-one@example.com')
  await turn(srv, c, 'مكيفي خربان')
  const answer = await turn(srv, c, 'الصفا')
  assert.ok(answer.calls[0].includes('SECRET-AC'))
  assert.ok(past(answer.data[0].history).length > 0)
  const need = await turn(srv, c, 'أبي سباك')
  assert.deepEqual(past(need.data[0].history), [])
  assert.ok(!need.calls.join().includes('SECRET'))
})

test('البحث والتذكير يعملان من العامة مع طلبين', async () => {
  const { c, ac } = await two('general-tools@example.com')
  const found = await turn(srv, c, 'ابحث عن محل تكييف في جدة')
  assert.equal(found.reply.cards.length > 0, true)
  const reminder = await c.post('/commands', {
    id: crypto.randomUUID(),
    type: 'reminder.create',
    requestId: ac,
    note: 'موعد الفني',
    due: new Date(Date.now() + 1500).toISOString(),
    repeat: 'none',
    delivery: 'server',
  })
  assert.equal(reminder.status, 200, reminder.raw)
  let fired = false
  for (let i = 0; i < 80 && !fired; i++) {
    await new Promise((r) => setTimeout(r, 100))
    fired = (await snapshot(c)).messages.some((m) => m.text.includes('موعد الفني'))
  }
  assert.ok(fired, 'لم يصل التذكير')
})
