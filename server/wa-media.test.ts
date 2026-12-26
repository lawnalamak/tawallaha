import assert from 'node:assert/strict'
import test from 'node:test'
import { readMedia } from './wa/media.js'

const cfg = { phoneId: '555', version: 'v24.0', token: 'wa-secret', key: 'ai-secret', model: 'vision' }
const audio = { type: 'audio', mediaId: '1234' }
const url = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1234&token=private'
const meta = { id: '1234', url, file_size: 4, mime_type: 'audio/ogg; codecs=opus' }
function file(type = 'audio/ogg', data = 'OggS') {
  return new Response(data, { headers: { 'content-type': type } })
}

function setup(...responses: Response[]) {
  const calls: Request[] = []
  const request: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init))
    const response = responses.shift()
    if (!response) throw new Error('Unexpected request')
    return response
  }
  return { request, calls }
}

test('scopes media retrieval to the phone, separates credentials and transcribes voice', async () => {
  const { request, calls } = setup(Response.json(meta), file(), Response.json({ text: '  أبغى شقة  ' }))
  assert.equal(await readMedia(cfg, audio, request), 'أبغى شقة')
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      'https://graph.facebook.com/v24.0/1234?phone_number_id=555',
      url,
      'https://api.openai.com/v1/audio/transcriptions',
    ],
  )
  assert.ok(calls.every((c) => c.redirect === 'manual'))
  assert.deepEqual(
    calls.map((c) => c.headers.get('authorization')),
    ['Bearer wa-secret', 'Bearer wa-secret', 'Bearer ai-secret'],
  )
  const form = await calls[2].formData()
  assert.equal(form.get('model'), 'gpt-4o-mini-transcribe')
  assert.equal(form.has('language'), false)
  const voice = form.get('file') as File
  assert.equal(voice.name, 'voice.ogg')
  assert.equal(voice.type, 'audio/ogg')
  assert.equal(await voice.text(), 'OggS')
})

test('describes an inline image without forwarding the private link or enabling tools', async () => {
  const { request, calls } = setup(
    Response.json({ ...meta, mime_type: 'image/png' }),
    file('image/png', 'abcd'),
    Response.json({
      status: 'completed',
      output: [
        { type: 'reasoning' },
        { type: 'message', content: [{ type: 'output_text', text: 'قطعة غيار' }] },
      ],
    }),
  )
  assert.equal(await readMedia(cfg, { type: 'image', mediaId: '1234' }, request), 'قطعة غيار')
  const data = await calls[2].json()
  assert.equal(data.store, false)
  assert.equal(data.tools, undefined)
  assert.equal(data.input[0].content[0].image_url, 'data:image/png;base64,YWJjZA==')
  assert.doesNotMatch(JSON.stringify(data), /wa-secret|lookaside|private/)
})

test('rejects unsupported input before fetching', async () => {
  const { request, calls } = setup()
  for (const item of [
    { type: 'document', mediaId: '1234' },
    { type: 'image' },
    { type: 'audio', mediaId: '../path' },
  ]) {
    await assert.rejects(readMedia(cfg, item, request), /MEDIA_UNAVAILABLE/)
  }
  assert.equal(calls.length, 0)
})

test('rejects foreign hosts, redirects, mismatched IDs, MIME and size', async () => {
  for (const change of [
    { url: 'http://lookaside.fbsbx.com/whatsapp_business/attachments/' },
    { url: 'https://lookaside.fbsbx.com.example.org/whatsapp_business/attachments/' },
    { url: 'https://example.org@lookaside.fbsbx.com/whatsapp_business/attachments/' },
    { url: 'https://lookaside.fbsbx.com/elsewhere' },
    { id: '4321' },
    { file_size: 99999999 },
    { mime_type: 'image/jpeg' },
    { mime_type: 'audio/invalid' },
  ]) {
    const { request, calls } = setup(Response.json({ ...meta, ...change }))
    await assert.rejects(readMedia(cfg, audio, request), /MEDIA_UNAVAILABLE/)
    assert.equal(calls.length, 1)
  }
  for (const invalid of [
    Response.redirect('https://example.org'),
    file('application/octet-stream'),
    file('audio/ogg', '12345'),
    file('audio/ogg', '123'),
  ]) {
    const { request, calls } = setup(Response.json(meta), invalid)
    await assert.rejects(readMedia(cfg, audio, request), /MEDIA_UNAVAILABLE/)
    assert.equal(calls.length, 2)
  }
})

test('fails closed on empty responses and redacts provider errors', async () => {
  for (const response of [Response.json({ text: '   ' }), new Response('ai-secret', { status: 401 })]) {
    const { request } = setup(Response.json(meta), file(), response)
    await assert.rejects(readMedia(cfg, audio, request), { message: 'MEDIA_UNAVAILABLE' })
  }
  await assert.rejects(
    readMedia(cfg, audio, async () => {
      throw new Error('wa-secret')
    }),
    { message: 'MEDIA_UNAVAILABLE' },
  )
})
