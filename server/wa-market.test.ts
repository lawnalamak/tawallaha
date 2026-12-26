import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicNumbers, parseQuote, shareDraft } from './wa/market.js'
import * as voice from './wa/voice.js'
import type { Collection } from './wa/tasks.js'
test('only direct public WhatsApp citations become draft targets, never embedded text', () => {
  const contacts = publicNumbers([
    'https://wa.me/966501234567?text=bad',
    'https://wa.me.evil.org/123456789',
    'https://wa.me/966501234567',
    'https://api.whatsapp.com/send?phone=12025550101',
    'http://wa.me/966511111111',
    'https://wa.me/966530999475',
  ])
  assert.deepEqual(contacts, ['966501234567', '12025550101'])
  const draft = shareDraft(
    { contacts, summary: 'private brief', language: 'ar', token: 'foo', expires: 999, offers: [] },
    'https://pilot.example/q/id',
  )
  assert.doesNotMatch(draft, /bad|private brief/)
  assert.match(decodeURIComponent(draft), /pilot.example\/q\/id\/foo/)
  assert.equal(parseQuote('كشف ٧٥ ريال | بعد ساعة | تواصل', false)?.fields.kind, 'visit')
  assert.equal(parseQuote('١٢٠ | بعد ساعة', false), undefined)
})
test('voice gateway denies default, missing consent list, arbitrary destinations and unconfirmed prices', async () => {
  let calls = 0
  const mock = async () => {
    calls++
    return Response.json({
      id: 'test-call',
      status: 'ended',
      assistantId: 'a',
      artifact: { structuredOutputs: { bid: { result: { confirmed: false, price: 100 } } } },
    })
  }
  const config = {
    VOICE_MODE: 'pilot',
    VOICE_RECIPIENTS: '12025550102',
    VAPI_PRIVATE_KEY: 'fixture',
    VAPI_ASSISTANT_ID: 'a',
    VAPI_PHONE_NUMBER_ID: 'line',
    VAPI_OUTPUT_ID: 'bid',
  }
  await voice.dial({}, '12025550102', 'test', mock)
  await voice.dial(config, '12025550103', 'test', mock)
  assert.equal(calls, 0)
  assert.equal(await voice.readCall(config, 'test-call', mock), 'failed')
  const c: Collection = {
    summary: 'test',
    token: 'foo',
    language: 'ar',
    expires: 60000,
    offers: [],
    call: { ticket: 'abc', until: 1000, status: 'pending' },
    invites: [{ id: 'abc', provider: 'test', key: 'a', name: 'محل', state: 'accepted' }],
  }
  voice.resolve(c, 'waiting', 800)
  assert.equal(c.offers.length, 0)
  assert.equal(c.call?.status, 'unconfirmed')
})
test('unclaimed partner login expires before a late WhatsApp message', async () => {
  const { accessBook } = await import('./wa/accounts.js')
  let state: unknown
  const db = {
    async get<T>() {
      return structuredClone(state) as T
    },
    async put<T>(key: string, v: T) {
      assert.equal(key, 'access')
      state = structuredClone(v)
    },
    async setAlarm() {},
    async deleteAll() {
      state = undefined
    },
  }
  const id = (await (
    await accessBook(db, {
      create: { email: 'test@example.org', chat: 'x', expires: Date.now() - 1 },
      ip: 'fixture',
    })
  ).json()) as string
  assert.equal(await (await accessBook(db, { take: id, chat: 'x' })).json(), null)
})
