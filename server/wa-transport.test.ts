import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  deliveryEvents,
  WhatsAppRejection,
  incoming,
  sendText,
  verifySignature,
} from './wa/transport.js'

test('webhook verifies only an exact signed byte sequence with its intended app secret', async () => {
  const bytes = new TextEncoder().encode('{ "text": "مرحباً" }')
  const secret = 'test-secret'
  const signed = 'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex')
  assert.equal(await verifySignature(bytes.buffer, signed, secret), true)
  for (const header of [
    null,
    '',
    signed.slice(0, -1),
    signed + '0',
    signed.replace('sha256', 'sha1'),
    signed + ', ' + signed,
  ]) {
    assert.equal(await verifySignature(bytes.buffer, header, secret), false)
  }
  assert.equal(await verifySignature(bytes.buffer, signed, ''), false)
  assert.equal(await verifySignature(bytes.buffer, signed, 'another'), false)
  bytes[1] = 9
  assert.equal(await verifySignature(bytes.buffer, signed, secret), false)
})

const phoneId = '101'
const wabaId = '202'
const from = '966500000001'
const message = {
  from,
  id: 'wamid.msg',
  timestamp: '1770000123',
  type: 'text',
  text: { body: 'وش عندك؟' },
}
const batch = (messages: unknown[], number = phoneId) => ({
  field: 'messages',
  value: { messaging_product: 'whatsapp', metadata: { phone_number_id: number }, messages },
})
const envelope = (...changes: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: wabaId, changes }],
})

test('messages are isolated by business and destination, use the actual sender and skip duplicates and statuses', () => {
  const other = { ...message, id: 'wamid.other' }
  const payload = envelope(
    null,
    batch([other], '999'),
    { ...batch([other]), field: 'message_echoes' },
    { field: 'messages', value: { metadata: { phone_number_id: phoneId }, statuses: [other] } },
    batch([{ ...message, context: { from: '966500000002' } }, message]),
  )
  payload.entry.unshift({ id: '666', changes: [batch([other])] })
  assert.deepEqual(incoming(payload, phoneId, wabaId), [
    { ...message, timestamp: 1770000123, text: message.text.body },
  ])
})

test('malformed messages cannot spoof a sender or accidentally become text', () => {
  const payload = envelope(
    batch([
      null,
      {},
      { ...message, timestamp: '1.2' },
      { ...message, id: '' },
      { ...message, from: '+966500000001' },
      { ...message, text: { body: ' ' } },
      { ...message, type: 'system' },
      { ...message, type: 'audio', audio: { id: '../fake' } },
    ]),
  )
  for (const event of [null, {}, payload, { ...envelope(batch([message])), object: 'page' }]) {
    assert.deepEqual(incoming(event, phoneId, wabaId), [])
  }
})

test('only supported media IDs and captions survive, other content is marked unsupported', () => {
  const items = ['image', 'document', 'audio', 'sticker'].map((type, i) => ({
    ...message,
    id: 'msg' + i,
    type,
    [type]: { id: '765', caption: i === 0 ? 'عرض' : undefined },
  }))
  assert.deepEqual(
    incoming(envelope(batch(items)), phoneId, wabaId).map(({ type, mediaId, text }) => [
      type,
      mediaId,
      text,
    ]),
    [
      ['image', '765', 'عرض'],
      ['document', '765', ''],
      ['audio', '765', ''],
      ['unsupported', undefined, ''],
    ],
  )
})

const config = { phoneId, version: 'v23.0', token: 'fake-test-token' }
test('send targets the intended recipient with private bearer header and returns the acknowledgement ID', async () => {
  let called = 0
  const outbound: typeof fetch = async (url, opts) => {
    called++
    assert.equal(url, 'https://graph.facebook.com/v23.0/101/messages')
    assert.equal(opts?.method, 'POST')
    assert.equal(opts?.redirect, 'manual')
    assert.equal(new Headers(opts?.headers).get('authorization'), 'Bearer ' + config.token)
    assert.deepEqual(JSON.parse(String(opts?.body)), {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: from,
      type: 'text',
      text: { preview_url: false, body: 'هلا' },
    })
    return Response.json({ messages: [{ id: 'wamid.sent' }] })
  }
  assert.equal(await sendText(config, from, 'هلا', outbound), 'wamid.sent')
  assert.equal(called, 1)
})

test('send never propagates tokens, payloads or provider errors and never retries uncertain sends', async () => {
  const secret = 'private-text'
  const diagnostic = config.token + from + secret
  let calls = 0
  for (const fail of [
    () => {
      throw new Error(diagnostic)
    },
    () => new Response(diagnostic, { status: 401 }),
    () => new Response(diagnostic),
    () => Response.json({ error: diagnostic }),
  ]) {
    await assert.rejects(
      sendText(config, from, secret, async () => {
        calls++
        return fail()
      }),
      (error: Error) =>
        !error.cause && ![config.token, from, secret].some((value) => error.stack?.includes(value)),
    )
  }
  assert.equal(calls, 4)
  const never: typeof fetch = async () => {
    calls++
    throw new Error()
  }
  await assert.rejects(sendText({ ...config, phoneId: '../other' }, from, secret, never), /Invalid/)
  await assert.rejects(sendText({ ...config, version: 'v22.0?x' }, from, secret, never), /Invalid/)
  await assert.rejects(sendText(config, 'unknown', secret, never), /Invalid/)
  await assert.rejects(sendText(config, from, 'a'.repeat(4097), never), /Invalid/)
  assert.equal(calls, 4)
})

test('delivery reports are scoped and only disclose fixed statuses or numeric codes', () => {
  const statuses = [
    { status: 'sent' },
    { status: 'delivered' },
    { status: 'read' },
    { status: 'failed', errors: [{ code: 131000, message: from }] },
    { status: from },
  ]
  const event = { field: 'messages', value: { metadata: { phone_number_id: phoneId }, statuses } }
  assert.deepEqual(
    [...deliveryEvents(envelope(event), phoneId, wabaId)],
    ['wa_delivery_sent', 'wa_delivery_delivered', 'wa_delivery_read', 'wa_delivery_failed 131000'],
  )
  assert.deepEqual([...deliveryEvents(envelope(event), '998', wabaId)], [])
  assert.deepEqual([...deliveryEvents(envelope(event), phoneId, '999')], [])
  assert.deepEqual(incoming(envelope(event), phoneId, wabaId), [])
})
test('Meta expiry is distinguishable without recording the provider message', async () => {
  await assert.rejects(
    sendText(config, from, 'hi', async () =>
      Response.json({ error: { code: 190, error_subcode: 463, message: from } }, { status: 401 }),
    ),
    (error: Error) =>
      error instanceof WhatsAppRejection &&
      error.status === 401 &&
      error.code === 190 &&
      error.subcode === 463 &&
      !JSON.stringify(error).includes(from),
  )
})

test('distinguishes missing messaging account access without logging an account ID', async () => {
  for (const [message, denied] of [
    ['(#10) Viewer cannot access the provided Paid Message Account ' + from, true],
    ['(#10) Other permission issue ' + from, false],
  ] as const) {
    await assert.rejects(
      sendText(config, from, 'hi', async () =>
        Response.json({ error: { code: 10, message } }, { status: 400 }),
      ),
      (error: Error) =>
        error instanceof WhatsAppRejection &&
        error.messagingAccountDenied === denied &&
        !JSON.stringify(error).includes(from),
    )
  }
})
