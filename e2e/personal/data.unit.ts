import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  commandSchema,
  offerVersion,
  snapshotSchema,
  type CommandInput,
} from '../../shared/contracts/personal'
import { demoGateway, type Storage } from '../../src/portals/personal/data/demo'
import { httpGateway } from '../../src/portals/personal/data/http'
import { nextToSend, unclaimed, visible, type Queued } from '../../src/portals/personal/data/outbox'
import { LANGUAGES, ar, detectLang } from '../../src/portals/personal/i18n'
import { looksSensitive, normalizePhone, safeUrl } from '../../src/portals/personal/lib/format'
import { calendarFile } from '../../src/portals/personal/lib/ics'

function memory(): Storage {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => structuredClone(map.get(key)) as T | undefined,
    set: async (key, value) => void map.set(key, structuredClone(value)),
    del: async (key) => void map.delete(key),
  }
}

function setup() {
  let clock = Date.parse('2027-01-10T08:00:00Z')
  const gateway = demoGateway(memory(), { arabic: () => true, now: () => clock })
  const send = (input: CommandInput, id: string = crypto.randomUUID()) =>
    gateway.send(commandSchema.parse({ ...input, id }))
  const ask = async (text: string) => {
    const snapshot = await send({ type: 'message.send', text, attachments: [] })
    return snapshot.requests[0]
  }
  return { gateway, send, ask, advance: (ms: number) => (clock += ms) }
}

/** يصل بالطلب إلى موافقة التواصل ثم إلى العرضين. */
async function toOffers(env: ReturnType<typeof setup>, requestId: string) {
  let snapshot = await env.gateway.load()
  for (let i = 0; i < 4; i++) snapshot = await env.gateway.simulate(requestId)
  const approval = snapshot.approvals.find((a) => a.requestId === requestId && a.state === 'pending')!
  await env.send({ type: 'approval.decide', approvalId: approval.id, approve: true })
  return env.gateway.simulate(requestId)
}

test('إعادة إرسال نفس الأمر لا تكرر الطلب', async () => {
  const env = setup()
  await env.send(
    { type: 'message.send', text: 'دور لي شقة', attachments: [] },
    '0a1b2c3d-1111-4222-8333-444455556666',
  )
  const snapshot = await env.send(
    { type: 'message.send', text: 'دور لي شقة', attachments: [] },
    '0a1b2c3d-1111-4222-8333-444455556666',
  )
  assert.equal(snapshot.requests.length, 1)
  assert.equal(snapshot.messages.filter((m) => m.from === 'me').length, 1)
  snapshotSchema.parse(snapshot)
})

test('احتياجات مختلفة وغير مصنفة ومتزامنة تصير طلبات مستقلة', async () => {
  const env = setup()
  const needs = [
    'أبي أحد يعلّم أبوي على الجوال',
    'سيارتي تعطلت',
    'ودي بهدية لجدتي',
    'قطتي تحتاج من يهتم فيها يومين',
  ]
  await Promise.all(needs.map((text) => env.send({ type: 'message.send', text, attachments: [] })))
  const snapshot = await env.gateway.load()
  assert.equal(snapshot.requests.length, 4)
  assert.equal(new Set(snapshot.requests.map((r) => r.ref)).size, 4)
  assert.ok(snapshot.requests.every((r) => r.status === 'received'))
})

test('لا تواصل ولا عروض قبل موافقة المستخدم', async () => {
  const env = setup()
  const request = await env.ask('مكيف خربان')
  let snapshot = await env.gateway.load()
  for (let i = 0; i < 10; i++) snapshot = await env.gateway.simulate(request.id)
  assert.equal(snapshot.offers.length, 0)
  assert.equal(snapshot.approvals.filter((a) => a.state === 'pending').length, 1)
  assert.ok(!snapshot.requests[0].events.some((e) => e.type === 'sent'))
})

test('رفض الموافقة يبقي الطلب دون تواصل', async () => {
  const env = setup()
  const request = await env.ask('مورد أكياس')
  let snapshot = await env.gateway.load()
  for (let i = 0; i < 4; i++) snapshot = await env.gateway.simulate(request.id)
  await env.send({ type: 'approval.decide', approvalId: snapshot.approvals[0].id, approve: false })
  for (let i = 0; i < 5; i++) snapshot = await env.gateway.simulate(request.id)
  assert.equal(snapshot.offers.length, 0)
  assert.ok(!snapshot.requests[0].events.some((e) => e.type === 'sent'))
})

test('تعديل الوصف يبطل الموافقة القديمة ويطلب موافقة على الجديد دون مسح السجل', async () => {
  const env = setup()
  const request = await env.ask('أبي ستائر')
  for (let i = 0; i < 4; i++) await env.gateway.simulate(request.id)
  await env.send({ type: 'request.edit', requestId: request.id, detail: 'أبي ستائر رمادية' })
  const snapshot = await env.gateway.simulate(request.id)
  const states = snapshot.approvals.map((a) => a.state)
  assert.deepEqual(states, ['expired', 'pending'])
  assert.deepEqual(snapshot.approvals[1].shares, ['أبي ستائر رمادية'])
  assert.equal(snapshot.requests[0].events.filter((e) => e.type === 'approval_requested').length, 2)
})

test('التفاوض ثم اختيار العرض ثم التأكيد ثم الإكمال', async () => {
  const env = setup()
  const request = await env.ask('مكيف خربان')
  let snapshot = await toOffers(env, request.id)
  assert.equal(snapshot.offers.length, 2)
  const [first, second] = snapshot.offers

  await env.send({
    type: 'offer.action',
    offerId: first.id,
    action: 'discount',
    target: 200,
    seen: offerVersion(first),
  })
  snapshot = await env.gateway.simulate(request.id)
  const reduced = snapshot.offers.find((o) => o.id === first.id)!
  assert.equal(reduced.previousPrice, 280)
  assert.equal(reduced.price, 252)

  snapshot = await env.send({
    type: 'offer.action',
    offerId: second.id,
    action: 'accept',
    seen: offerVersion(second),
  })
  assert.equal(snapshot.appointments.length, 0, 'الاختيار وحده لا يحجز')
  // تبديل الاختيار يلغي التأكيد المعلق للعرض السابق.
  snapshot = await env.send({
    type: 'offer.action',
    offerId: first.id,
    action: 'accept',
    seen: offerVersion(reduced),
  })
  const pending = snapshot.approvals.filter((a) => a.state === 'pending')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].offerId, first.id)
  assert.ok(pending[0].shares.length > 0)

  snapshot = await env.send({ type: 'approval.decide', approvalId: pending[0].id, approve: true })
  assert.equal(snapshot.requests[0].status, 'confirmed')
  assert.equal(snapshot.offers.find((o) => o.id === second.id)!.state, 'rejected')
  assert.equal(snapshot.appointments.length, 1)

  await env.gateway.simulate(request.id)
  snapshot = await env.gateway.simulate(request.id)
  assert.equal(snapshot.requests[0].status, 'completed')
  const keys = snapshot.notifications.map((n) => n.dedupeKey)
  assert.equal(new Set(keys).size, keys.length, 'لا تنبيهات مكررة')
})

test('العرض المنتهي لا يُقبل', async () => {
  const env = setup()
  const request = await env.ask('مكيف')
  const snapshot = await toOffers(env, request.id)
  env.advance(49 * 3600_000)
  assert.equal((await env.gateway.load()).offers[0].state, 'expired')
  await assert.rejects(
    env.send({
      type: 'offer.action',
      offerId: snapshot.offers[0].id,
      action: 'accept',
      seen: offerVersion(snapshot.offers[0]),
    }),
  )
})

test('الإلغاء يسحب العروض والمواعيد والتذكيرات والموافقات', async () => {
  const env = setup()
  const request = await env.ask('مكيف')
  const offers = await toOffers(env, request.id)
  await env.send({
    type: 'offer.action',
    offerId: offers.offers[0].id,
    action: 'accept',
    seen: offerVersion(offers.offers[0]),
  })
  await env.send({
    type: 'reminder.create',
    note: 'راجع العروض',
    due: '2027-02-01T08:00:00.000Z',
    repeat: 'none',
    delivery: 'calendar',
    requestId: request.id,
  })
  const snapshot = await env.send({ type: 'request.cancel', requestId: request.id })
  assert.equal(snapshot.requests[0].status, 'cancelled')
  assert.ok(snapshot.offers.every((o) => o.state === 'withdrawn'))
  assert.ok(snapshot.approvals.every((a) => a.state !== 'pending'))
  assert.ok(snapshot.reminders.every((r) => r.state === 'cancelled'))
  await assert.rejects(env.send({ type: 'request.pause', requestId: request.id }))
})

test('الذاكرة لا تحفظ قبل أن يسمح المستخدم، وتذكير الماضي مرفوض', async () => {
  const env = setup()
  const save: CommandInput = { type: 'memory.upsert', category: 'city', value: 'جدة' }
  await assert.rejects(env.send(save))
  await env.send({ type: 'preferences.set', preferences: { memoryEnabled: true } })
  assert.equal((await env.send(save)).memory.length, 1)
  assert.equal((await env.send({ type: 'memory.delete' })).memory.length, 0)
  await assert.rejects(
    env.send({
      type: 'reminder.create',
      note: 'x',
      due: '2020-01-01T00:00:00.000Z',
      repeat: 'none',
      delivery: 'server',
    }),
  )
})

test('مستخدم واتساب السابق يستعيد بياناته، والجديد يبدأ فارغًا', async () => {
  for (const existing of [true, false]) {
    const env = setup()
    const link = await env.gateway.startLink('+966501234567')
    assert.equal((await env.gateway.linkStatus(link.linkId)).state, 'pending')
    await env.gateway.simulateVerification(link.linkId, existing)
    const status = await env.gateway.linkStatus(link.linkId)
    assert.equal(status.state, 'verified')
    const snapshot = await env.gateway.load()
    assert.equal(snapshot.account?.hasWhatsAppHistory, existing)
    assert.equal(snapshot.requests.length, existing ? 1 : 0)
    if (existing) assert.equal(snapshot.requests[0].channel, 'whatsapp')
    assert.ok(!JSON.stringify(snapshot).includes('501234567'), 'الرقم لا يظهر كاملًا')
    env.advance(11 * 60_000)
    assert.equal((await env.gateway.linkStatus(link.linkId)).state, 'expired')
  }
})

test('الربط الحقيقي يصنف الأخطاء ولا يقبل ردًا مخالفًا للعقد', async () => {
  const reply = (status: number, body: unknown = {}) =>
    httpGateway('/api/personal/', async () => new Response(JSON.stringify(body), { status }))
  await assert.rejects(reply(503).load(), { kind: 'network' })
  await assert.rejects(reply(401).load(), { kind: 'auth' })
  await assert.rejects(reply(422).load(), { kind: 'rejected' })
  await assert.rejects(reply(200, { nope: true }).load(), { kind: 'rejected' })
  await assert.rejects(
    httpGateway('/x', async () => {
      throw new TypeError('offline')
    }).load(),
    { kind: 'network' },
  )
  let seen: { url: string; init?: RequestInit } | undefined
  const empty = await setup().gateway.load()
  await httpGateway('/api/personal/', async (url, init) => {
    seen = { url: String(url), init }
    return new Response(JSON.stringify(empty))
  }).load()
  assert.equal(seen!.url, '/api/personal/snapshot')
  assert.equal(seen!.init!.credentials, 'include')
  assert.equal(new Headers(seen!.init!.headers).get('x-tawallaha-client'), 'personal')
})

test('خادم الإصدار: كوكي جلسة منتهية لا تمنع ربط الجوال، والجلسة الحية لا تُمس', async () => {
  // قواعد 79d7ede: يرفض الربط (409) ما دامت كوكي دون اسم حسابها، والخروج يمسح المنتهية وحدها.
  function release(session: 'dead' | 'live') {
    let cookie = true
    const gateway = httpGateway('/api/personal', async (_url, init) => {
      if (init?.method === 'DELETE') {
        if (session === 'live') return new Response('{}', { status: 409 })
        cookie = false
        return new Response(null, { status: 204 })
      }
      if (cookie) return new Response('{}', { status: 409 })
      return new Response(
        JSON.stringify({
          linkId: 'link-0001',
          code: 'TW-ABCD2345',
          waUrl: 'https://wa.me/966500000000',
          expiresAt: '2027-01-10T08:10:00.000Z',
        }),
      )
    })
    return { gateway, kept: () => cookie }
  }
  const dead = release('dead')
  assert.equal((await dead.gateway.startLink('+966501234567')).code, 'TW-ABCD2345')
  const live = release('live')
  await assert.rejects(live.gateway.startLink('+966501234567'), { kind: 'identity' })
  assert.equal(live.kept(), true)
})

test('الخروج دون اتصال: لا يُطلب شيء باسم الجلسة قبل إنهائها على الخادم', async () => {
  const kept = memory()
  const storage = { ...kept, set: async (k: string, v: unknown) => (await kept.set(k, v), true) }
  let online = false
  const seen: string[] = []
  const snapshot = await setup().gateway.load()
  const gateway = httpGateway(
    '/api/personal',
    async (url, init) => {
      if (!online) throw new TypeError('offline')
      const owner = new Headers(init?.headers).get('x-tawallaha-account')
      seen.push([init?.method ?? 'GET', String(url).replace('/api/personal', ''), owner].join(' '))
      return init?.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(snapshot))
    },
    storage,
  )
  assert.equal(await gateway.unlink('acc_a'), 'pending')
  // ما دام دون اتصال فلا جلسة على هذا الجهاز.
  await assert.rejects(gateway.load(), { kind: 'auth' })
  await assert.rejects(gateway.startEmail('b@example.com', 'ar'), { kind: 'network' })
  online = true
  await gateway.load()
  await gateway.load()
  assert.deepEqual(seen, ['DELETE /session acc_a', 'GET /snapshot ', 'GET /snapshot '])
})

test('طلبان معًا بعد خروج مؤجل ينهيان الجلسة مرة واحدة، فلا يمسح ردٌّ متأخر جلسة جديدة', async () => {
  const kept = memory()
  await kept.set('logout', 'acc_a')
  const snapshot = await setup().gateway.load()
  let deletes = 0
  const gateway = httpGateway(
    '/api/personal',
    async (_url, init) => {
      if (init?.method !== 'DELETE') return new Response(JSON.stringify(snapshot))
      deletes++
      await new Promise((done) => setTimeout(done, 20))
      return new Response(null, { status: 204 })
    },
    { ...kept, set: async () => true },
  )
  await Promise.all([gateway.load(), gateway.load()])
  assert.equal(deletes, 1)
})

test('خروج دون اتصال يتعذر حفظه على الجهاز لا يدّعي أنه تم', async () => {
  const gateway = httpGateway(
    '/api/personal',
    async () => {
      throw new TypeError('offline')
    },
    { ...memory(), set: async () => false },
  )
  await assert.rejects(gateway.unlink('acc_a'), { kind: 'network' })
  await assert.rejects(gateway.load(), { kind: 'network' })
})

test('كل لغة تحمل كل المفاتيح ونفس المتغيرات', async () => {
  const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join()
  for (const [code, info] of Object.entries(LANGUAGES)) {
    const dict = await info.load()
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(ar).sort(), code)
    for (const [key, value] of Object.entries(dict)) {
      assert.ok(value.trim(), code + ' ' + key)
      assert.equal(slots(value), slots(ar[key as keyof typeof ar]), code + ' ' + key)
    }
  }
  assert.equal(detectLang(['ar-EG']), 'ar')
  assert.equal(detectLang(['ur-PK', 'en']), 'ur')
  assert.equal(detectLang(['fr-FR']), 'ar')
})

test('الأرقام والروابط والبيانات الحساسة', () => {
  assert.equal(normalizePhone('٠٥٠١٢٣٤٥٦٧'), '+966501234567')
  assert.equal(normalizePhone('+249 91 234 5678'), '+249912345678')
  assert.equal(normalizePhone('123'), null)
  assert.ok(looksSensitive('هويتي 1012345678'))
  assert.ok(looksSensitive('4111 1111 1111 1111'))
  assert.ok(!looksSensitive('ميزانيتي 3000 ريال'))
  assert.equal(safeUrl('javascript:alert(1)'), null)
  assert.equal(safeUrl('data:text/html,x'), null)
})

test('ملف التقويم يهرب النص ويطوي الأسطر دون قطع الحروف', () => {
  const file = calendarFile({
    id: '1',
    title: 'موعد; مع, فني التكييف '.repeat(6) + '\nسطر',
    start: '2027-01-12T07:00:00.000Z',
    repeat: 'weekly',
  })
  assert.ok(file.includes('DTSTART:20270112T070000Z'))
  assert.ok(file.includes('RRULE:FREQ=WEEKLY'))
  for (const line of file.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line)
  const unfolded = file.replace(/\r\n /g, '')
  assert.ok(unfolded.includes('موعد\\; مع\\, فني'))
  assert.ok(unfolded.includes('\\nسطر'))
  assert.ok(!unfolded.includes('\uFFFD'))
})

const codeFor = async (env: ReturnType<typeof setup>, email: string) => {
  const started = await env.gateway.startEmail(email, 'ar')
  return { ...started, code: (await env.gateway.demoCode(started.challengeId))! }
}
const wrong = (code: string) => (code === '000000' ? '111111' : '000000')

test('رمز البريد: خاطئ، منتهٍ، لمرة واحدة، وإعادة الإرسال تلغي السابق', async () => {
  const env = setup()
  const first = await codeFor(env, 'a@example.com')
  assert.deepEqual(await env.gateway.verifyEmail(first.challengeId, wrong(first.code)), {
    state: 'invalid',
    attemptsLeft: 4,
  })
  await assert.rejects(env.gateway.startEmail('a@example.com', 'ar'), { kind: 'rejected' })
  env.advance(61_000)
  const second = await codeFor(env, 'a@example.com')
  assert.equal((await env.gateway.verifyEmail(first.challengeId, first.code)).state, 'expired')
  env.advance(11 * 60_000)
  assert.equal((await env.gateway.verifyEmail(second.challengeId, second.code)).state, 'expired')
  const third = await codeFor(env, 'a@example.com')
  for (let i = 0; i < 4; i++)
    assert.equal((await env.gateway.verifyEmail(third.challengeId, wrong(third.code))).state, 'invalid')
  assert.equal((await env.gateway.verifyEmail(third.challengeId, wrong(third.code))).state, 'locked')
  assert.equal((await env.gateway.verifyEmail(third.challengeId, third.code)).state, 'locked')
  env.advance(61_000)
  const fourth = await codeFor(env, 'a@example.com')
  const result = await env.gateway.verifyEmail(fourth.challengeId, fourth.code)
  assert.equal(result.state, 'verified')
  assert.equal((await env.gateway.verifyEmail(fourth.challengeId, fourth.code)).state, 'expired')
  const snapshot = snapshotSchema.parse(await env.gateway.load())
  assert.equal(snapshot.account?.phoneMasked, undefined)
  assert.equal(snapshot.account?.emailMasked, 'a•••@example.com')
})

test('لكل حساب بياناته، والضيف لا يُدمج، ولا يُقبل أمر لحساب غير صاحب الجلسة', async () => {
  const env = setup()
  const signIn = async (email: string) => {
    env.advance(61_000)
    const c = await codeFor(env, email)
    const result = await env.gateway.verifyEmail(c.challengeId, c.code)
    assert.equal(result.state, 'verified')
    return result.state === 'verified' ? result.account.id : ''
  }
  await env.ask('طلب ضيف')
  const a = await signIn('a@example.com')
  assert.equal((await env.gateway.load()).requests.length, 0)
  await env.ask('طلب الأول')
  await env.gateway.unlink(a)
  assert.equal((await env.gateway.load()).account, null)
  const b = await signIn('b@example.com')
  assert.notEqual(a, b)
  assert.equal((await env.gateway.load()).requests.length, 0)
  const command = commandSchema.parse({
    type: 'message.send',
    text: 'للأول',
    attachments: [],
    id: crypto.randomUUID(),
  })
  await assert.rejects(env.gateway.send(command, a), { kind: 'identity' })
  await assert.rejects(env.gateway.send(command, null), { kind: 'identity' })
  await env.gateway.deleteAccount(b)
  await signIn('a@example.com')
  assert.equal((await env.gateway.load()).requests[0].detail, 'طلب الأول')
})

test('صندوق الإرسال: لا يُرسل قبل التحقق ولا لغير صاحبه، ورسالة الضيف تحتاج تأكيدًا', () => {
  const item = (id: string, owner?: string): Queued => ({
    id,
    owner,
    guest: owner ? undefined : true,
    type: 'message.send',
    text: id,
    attachments: [],
    at: '2027-01-10T08:00:00Z',
  })
  const queue = [item('guest'), item('of-a', 'a'), item('of-b', 'b')]
  assert.equal(nextToSend(queue, 'a', false), undefined)
  assert.equal(nextToSend(queue, 'a', true)?.id, 'of-a')
  assert.equal(nextToSend(queue, 'b', true)?.id, 'of-b')
  assert.equal(nextToSend(queue, null, true)?.id, 'guest')
  assert.equal(nextToSend(queue, 'c', true), undefined)
  assert.deepEqual(
    unclaimed(queue, 'b').map((q) => q.id),
    ['guest'],
  )
  assert.equal(unclaimed(queue, null).length, 0)
  assert.deepEqual(
    visible(queue, 'b', true).map((q) => q.id),
    ['of-b'],
  )
})

test('ربط البريد الحقيقي: حالات الرمز وترويسة صاحب الأمر', async () => {
  const reply = (status: number, body: unknown = {}) =>
    httpGateway('/api/personal', async () => new Response(JSON.stringify(body), { status }))
  assert.deepEqual(await reply(400, { attemptsLeft: 2 }).verifyEmail('c', '000000'), {
    state: 'invalid',
    attemptsLeft: 2,
  })
  assert.equal((await reply(410).verifyEmail('c', '000000')).state, 'expired')
  assert.equal((await reply(429).verifyEmail('c', '000000')).state, 'locked')
  await assert.rejects(reply(503).verifyEmail('c', '000000'), { kind: 'network' })
  await assert.rejects(reply(429).startEmail('a@example.com', 'ar'), { kind: 'rejected' })
  await assert.rejects(reply(409).load(), { kind: 'identity' })
  let headers = new Headers()
  const empty = await setup().gateway.load()
  const gateway = httpGateway('/api/personal', async (_url, init) => {
    headers = new Headers(init!.headers)
    return new Response(JSON.stringify(empty))
  })
  const command = commandSchema.parse({ type: 'memory.delete', id: crypto.randomUUID() })
  await gateway.send(command, 'acc-1')
  assert.equal(headers.get('x-tawallaha-account'), 'acc-1')
  await gateway.send(command, null)
  assert.equal(headers.get('x-tawallaha-account'), null)
})

test('الخروج والحذف يسمّيان الحساب المعروض، ودونه لا يُطلب شيء من الخادم', async () => {
  const calls: string[] = []
  const gateway = httpGateway(
    'https://example.test/api/personal',
    async (url, init) => {
      const headers = init?.headers as Record<string, string>
      calls.push(`${init?.method} ${new URL(String(url)).pathname} ${headers['x-tawallaha-account']}`)
      return new Response(null, { status: 204 })
    },
    { get: async () => undefined, set: async () => true, del: async () => {} },
  )
  await assert.rejects(gateway.unlink(null), { kind: 'identity' })
  await assert.rejects(gateway.deleteAccount(null), { kind: 'identity' })
  assert.deepEqual(calls, [])
  await gateway.unlink('acc_a')
  await gateway.deleteAccount('acc_b')
  assert.deepEqual(calls, ['DELETE /api/personal/session acc_a', 'DELETE /api/personal/account acc_b'])
})
