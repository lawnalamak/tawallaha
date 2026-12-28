import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { isPersonalLink, personalLink } from './wa/personal-link.js'
import { A, OUTSIDE, world } from './wa-partner-harness.js'

const code = 'TW-ABCDEFGH'
const env = {
  PERSONAL_LINK_URL: 'https://tawallaha.com/api/personal/internal/whatsapp/verify',
  WA_LINK_SECRET: 'fixture-personal',
  PHONE_ID: '22',
  WA_ACCESS_TOKEN: 'fixture-text',
  GRAPH_VERSION: 'v24.0',
}
const item = { from: A, id: 'link.in', type: 'text', text: code, timestamp: 1700000000 }

test('only the personal endpoint sees signed links, never an assistant or a redirect', async () => {
  for (const text of [code, 'نعم ' + code, 'YES ' + code, 'ہاں ' + code, 'हाँ ' + code, 'হ্যাঁ ' + code]) {
    const calls: { url: string; init?: RequestInit }[] = []
    await personalLink(env, { ...item, text }, async (url, init) => {
      calls.push({ url: String(url), init })
      return calls.length === 1
        ? Response.json({ handled: true, reply: 'verified' })
        : Response.json({ messages: [{ id: 'ack' }] })
    })
    assert.equal(calls.length, 2)
    assert.equal(calls[0].url, env.PERSONAL_LINK_URL)
    assert.equal(calls[0].init?.redirect, 'manual')
    const raw = String(calls[0].init?.body)
    assert.deepEqual(JSON.parse(raw), { from: A, text, at: item.timestamp * 1000 })
    const headers = new Headers(calls[0].init?.headers)
    assert.equal(headers.get('authorization'), null)
    assert.equal(
      headers.get('x-tawallaha-signature'),
      'sha256=' + createHmac('sha256', env.WA_LINK_SECRET).update(raw).digest('hex'),
    )
    assert.equal(calls[1].url, 'https://graph.facebook.com/v24.0/22/messages')
    const message = JSON.parse(String(calls[1].init?.body))
    assert.equal(message.to, A)
    assert.equal(message.text.body, 'verified')
  }
})

test('duplicate, redirected, malformed and missing configuration responses do not expose the code', async () => {
  const calls: string[] = []
  const replies: string[] = []
  const request: typeof fetch = async (url, init) => {
    calls.push(String(url))
    if (String(url) === env.PERSONAL_LINK_URL) {
      if (calls.length === 1) return Response.json({ handled: true, duplicate: true })
      return Response.redirect('https://outside.invalid')
    }
    replies.push(JSON.parse(String(init?.body)).text.body)
    return Response.json({ messages: [{ id: 'accepted' }] })
  }
  await personalLink(env, item, request)
  assert.equal(replies.length, 0)
  await personalLink(env, { ...item, id: 'redirect' }, request)
  await personalLink(env, { ...item, id: 'redirect' }, request)
  await personalLink({ ...env, PERSONAL_LINK_URL: 'https://outside.invalid' }, { ...item, id: 'url' }, request)
  await personalLink({ ...env, WA_LINK_SECRET: '' }, { ...item, id: 'blank' }, request)
  await personalLink(env, { ...item, type: 'image', id: 'photo' }, request)
  await personalLink(env, { ...item, text: 'private ' + code, id: 'mixed' }, request)
  assert.equal(calls.filter((url) => url === env.PERSONAL_LINK_URL).length, 3)
  assert.ok(calls.every((url) => url === env.PERSONAL_LINK_URL || url.startsWith('https://graph.facebook.com/')))
  assert.equal(replies.length, 5)
  for (const reply of replies) {
    assert.match(reply, /تعذر تأكيد/)
    assert.ok(!reply.includes(code))
  }
})

test('signed webhook isolates linking from the chat even when the application is unavailable', async (t) => {
  const w = await world(t)
  assert.equal(isPersonalLink({ ...item, text: 'أبي شقة' }), false)
  await w.say(A, code)
  await w.say(OUTSIDE, code)
  assert.equal(w.sent.length, 1)
  assert.match(w.texts(A)[0], /تعذر تأكيد/)
  assert.deepEqual(await w.raw(w.room(A)), {})
  assert.ok(!w.logs.join('').includes(code))
})

test('the OTP sending room refuses a sender mismatch independently of the web host', async (t) => {
  const w = await world(t, {
    PARTNER_OTP: 'on',
    PARTNER_OTP_TEMPLATE: 'test_otp',
    PARTNER_OTP_SENDER_ID: '23',
  })
  const r = await w.room(A).fetch('https://chat.internal/otp', {
    method: 'POST',
    body: JSON.stringify({ phone: A, code: '123456', expires: Date.now() + 60_000 }),
  })
  assert.equal(r.status, 403)
  assert.equal(w.sent.length, 0)
  assert.deepEqual(await w.raw(w.room(A)), {})
  const verification = await w.call('partner/phone/code/verify', {
    state: 'a'.repeat(64),
    challengeId: 'a'.repeat(32),
    code: '123456',
  })
  assert.equal(verification.status, 403)
  assert.equal(verification.body.error, 'disabled')
})
