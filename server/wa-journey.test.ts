import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customerStep, appointmentTimer, recordReply, type Reply } from './wa/appointment.js'
import { fastest } from './wa/availability.js'
import { bidResponse } from './wa/provider-bids.js'
import { matches, dispatchCommand, singleRecipient, prepareInvites } from './wa/network.js'
import { minute, type Collection, type Tasks } from './wa/tasks.js'
import { PilotChat, type Environment } from './wa/worker.js'
import { contradictsRequest } from './wa/intent.js'
import { quoteCommand } from './wa/quotes.js'
const now = Date.now()
function sample(): Collection {
  return {
    summary: 'صيانة مكيف في الرياض',
    language: 'ar',
    expires: now + 360 * minute,
    token: 'example',
    offers: [120, 100].map((price, i) => ({
      kind: 'total',
      price,
      currency: 'SAR',
      name: 'ورشة ' + i,
      slot: i ? 'بعد ساعتين' : 'بعد ٢٠ دقيقة',
      submittedAt: now,
      nonce: String(i).repeat(32),
      coordinate: true,
      contact: '12025550102',
    })),
    invites: [0, 1].map((i) => ({
      name: 'ورشة ' + i,
      state: 'accepted',
      id: String(i).repeat(32),
      provider: 'provider' + i,
      key: 'provider-key',
    })),
  }
}
test('arrival, price and deadline reflect elapsed time, same scope, currency and uncertainty', () => {
  const c = sample()
  const out = quoteCommand({ collection: c }, 'مين يوصل أسرع؟', now, '')!
  assert.match(out, /#1 .*20 دقيقة/)
  assert.match(out, /#2 · 20 SAR/)
  assert.match(fastest(c, now + 5 * minute, 'مين يلحق خلال ١٠ دقائق؟'), /يتجاوز/)
  c.offers[1].kind = 'visit'
  assert.doesNotMatch(fastest(c, now), /يزيد/)
  c.offers[1].slot = 'بعد المغرب'
  assert.match(fastest(c, now + 21 * minute), /ما عندي/)
})
test('provider selection respects scope, consent and city across common phrasings', () => {
  const person = {
    name: 'ورشة',
    key: 'x',
    id: 'p1',
    service: 'فني تكييف',
    city: 'الرياض',
    expires: now + minute,
  }
  for (const [service, desc] of [
    ['فني تكييف', 'صيانة مكيف في الرياض'],
    ['نقل عفش', 'نقل أثاث بالرياض'],
    ['بنشر متنقل', 'تغيير كفر في الرياض'],
  ]) {
    assert.ok(matches({ ...person, service }, desc))
    assert.ok(!matches({ ...person, service, city: 'جدة' }, desc))
  }
  assert.ok(!matches(person, 'صيانة سيارة بالرياض'))
  assert.ok(dispatchCommand.test('إيه أرسل لهم'))
  assert.equal(singleRecipient('أرسل للأول فقط'), 1)
  assert.equal(singleRecipient('أرسل للثاني فقط'), 2)
  assert.equal(singleRecipient('لا ترسل للأول فقط'), undefined)
  const s: Tasks = {
    proposal: {
      summary: 'نقل أثاث',
      language: 'ar',
      until: now + minute,
      matches: { list: [person, { ...person, id: 'p2' }], until: now + minute },
    },
  }
  const sent = prepareInvites(s, now, 'x', 2)
  assert.ok(Array.isArray(sent))
  assert.deepEqual(
    sent.map((i) => i.provider),
    ['p2'],
  )
})
test('only the selected provider may confirm, duplicate, stale and out-of-order events rejected', () => {
  const c = sample()
  assert.ok(!customerStep(c, 'اعتمد الثاني', now)?.signal)
  const signal = customerStep(c, 'أكد الموعد', now)?.signal!
  assert.ok(signal)
  assert.ok(!customerStep(c, 'أكد الموعد', now)?.signal)
  const r: Reply = {
    code: signal.code,
    provider: 'provider1',
    providerKey: 'provider-key',
    ticket: c.offers[1].nonce,
    event: 'confirm',
  }
  for (const wrong of [
    { provider: 'provider0' },
    { code: 'x' },
    { ticket: c.offers[0].nonce },
    { providerKey: 'old' },
    { event: 'finish' as const },
  ])
    assert.equal(recordReply(c, { ...r, ...wrong }, now), undefined)
  assert.ok(recordReply(c, r, now))
  assert.equal(recordReply(c, r, now), undefined)
  assert.match(customerStep(c, 'وش صار', now)!.text, /أكّد المزوّد/)
  assert.ok(recordReply(c, { ...r, event: 'start' }, now))
  assert.ok(recordReply(c, { ...r, event: 'finish' }, now))
  assert.equal(c.appointment?.stage, 'reported')
  assert.match(customerStep(c, 'تم التنفيذ', now)!.text, /اكتمال/)
  assert.ok(!customerStep(c, 'تم التنفيذ', now)?.signal)
})
test('timeout and provider refusal release the choice while preserving numbering', () => {
  for (const timeout of [true, false]) {
    const c = sample()
    customerStep(c, 'اعتمد الأول', now)
    const signal = customerStep(c, 'أكد الموعد', now)!.signal!
    const r: Reply = {
      code: signal.code,
      provider: 'provider0',
      providerKey: 'provider-key',
      ticket: c.offers[0].nonce,
      event: 'decline',
    }
    if (timeout) assert.ok(appointmentTimer(c, now + 10 * minute))
    else assert.ok(recordReply(c, r, now))
    assert.equal(c.appointment, undefined)
    assert.ok(c.offers[0].withdrawn)
    assert.equal(recordReply(c, { ...r, event: 'confirm' }, now), undefined)
    assert.match(customerStep(c, 'اعتمد الثاني', now)!.text, /بانتظار اعتمادك/)
  }
})
test('revised terms invalidate pending review, unregistered link holders cannot coordinate', () => {
  const c = sample()
  customerStep(c, 'اعتمد 1', now)
  const i = c.invites![0]
  i.requested = true
  const form = new URLSearchParams({
    kind: 'total',
    currency: 'SAR',
    price: '110',
    slot: 'بعد ساعة',
    agree: 'yes',
    coordinate: 'yes',
    contact: 'yes',
  })
  assert.equal(bidResponse(c, i, form, now, '12025550102').status, 201)
  assert.equal(c.appointment, undefined)
  assert.ok(!customerStep(c, 'أكد الموعد', now)?.signal)
  delete c.invites
  assert.match(customerStep(c, 'اعتمد ١', now)!.text, /للمقارنة فقط/)
})
test('parallel short messages and daily message 81 are queued, duplicates ignored', async () => {
  const from = '12025550101'
  let saved: any,
    alarm: number | null = null
  const storage = {
    async get() {
      return structuredClone(saved)
    },
    async put<T>(_key: string, v: T) {
      saved = structuredClone(v)
    },
    async getAlarm() {
      return alarm
    },
    async setAlarm(t: number) {
      alarm = t
    },
    async deleteAll() {},
  }
  const chat = new PilotChat({ storage, id: 'unit' }, {
    CHATS: { idFromName: (k: string) => k },
    WABA_ID: '11',
    PHONE_ID: '22',
    REPLY_MODE: 'assistant',
    PILOT: 'on',
    PILOT_SENDERS: from,
    OPENAI_API_KEY: 'fixture',
    WA_ACCESS_TOKEN: 'fixture',
    WA_VERIFY_TOKEN: 'fixture',
    META_APP_SECRET: 'fixture',
  } as Environment)
  const send = (n: number) =>
    chat.fetch(
      new Request('https://chat.internal/inbox', {
        method: 'POST',
        body: JSON.stringify({
          from,
          id: 'm' + n,
          text: 'hello',
          type: 'text',
          timestamp: Math.floor(now / 1000),
        }),
      }),
    )
  for (let n = 1; n <= 81; n++) {
    assert.equal((await send(n)).status, 202)
    if (n === 10) assert.equal(saved.pending.length, 10)
    if (n >= 10) saved.pending = []
  }
  assert.equal((await send(81)).status, 204)
  assert.equal(saved.seen.length, 81)
})
test('reject explicit conflicting model years and districts', () => {
  assert.ok(contradictsRequest('كامري ٢٠٢١ في الرياض تحت ٧٠ ألف', 'كامري ٢٠١٩ في جدة بـ٦٤ ألف ريال'))
  assert.ok(contradictsRequest('شقة غرفتين شمال الرياض', 'غرفتين جنوب الرياض'))
  assert.ok(!contradictsRequest('شقة غرفتين شمال الرياض', 'غرفتين شمال الرياض'))
})
