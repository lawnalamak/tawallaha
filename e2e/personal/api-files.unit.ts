import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { snapshotSchema, type Attachment } from '../../shared/contracts/personal'
import { server, signIn, until, type Client, type Server } from './api.harness'

const uid = () => crypto.randomUUID()
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6])
const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj\n')

const upload = (c: Client, bytes: Uint8Array, type: string, name: string, id: string = uid()) => {
  const form = new FormData()
  form.set('id', id)
  form.set('file', new Blob([bytes as BlobPart], { type }), name)
  return c.post('/attachments', form)
}
const send = (c: Client, text: string, attachments: Partial<Attachment>[]) =>
  c.post('/commands', { id: uid(), type: 'message.send', text, attachments })
const state = async (c: Client) => snapshotSchema.parse((await c.get('/snapshot')).json)
const replied = (c: Client) =>
  until(
    () => state(c),
    (s) => s.messages.some((m) => m.from !== 'me'),
  )
const path = (url: string) => url.replace('/api/personal', '')

describe('المرفقات', () => {
  let srv: Server
  before(async () => (srv = await server()))
  after(() => srv.stop())

  test('صورة تُرفع برابط خاص، ويصفها النموذج ضمن الطلب، ولا يقرؤها حساب آخر', async () => {
    const { c } = await signIn(srv, 'photo@example.com')
    const id = uid()
    const stored = await upload(c, PNG, 'image/png', 'جدار.png', id)
    assert.equal(stored.status, 200, stored.raw)
    assert.equal(stored.json.url, '/api/personal/files/' + id)
    const file = await c.get(path(stored.json.url))
    assert.equal(file.status, 200)
    assert.equal(file.headers.get('content-type'), 'image/png')
    assert.equal(file.headers.get('x-content-type-options'), 'nosniff')
    assert.match(file.headers.get('cache-control')!, /private/)
    assert.equal(Number(file.headers.get('content-length')), PNG.length)

    const sent = await send(c, 'وش المشكلة هنا؟', [
      { id, kind: 'image', name: 'زور', size: 1, url: 'https://evil.example/x.png' },
    ])
    assert.equal(sent.status, 200, sent.raw)
    const [attachment] = snapshotSchema.parse(sent.json).messages[0].attachments
    // بيانات المرفق من الملف المحفوظ لا من الطلب.
    assert.deepEqual(attachment, {
      id,
      kind: 'image',
      name: 'جدار.png',
      mime: 'image/png',
      size: PNG.length,
      url: '/api/personal/files/' + id,
    })
    await replied(c)
    const vision = srv.fake.ai.find((a) => JSON.stringify(a.body).includes('input_image'))
    assert.ok(vision, 'وُصفت الصورة')
    assert.match(JSON.stringify(srv.fake.ai.at(-1)!.body.input), /صورة لجدار أبيض/)

    const other = await signIn(srv, 'spy@example.com')
    assert.equal((await other.c.get(path(stored.json.url))).status, 404)
    assert.equal((await srv.client().get(path(stored.json.url))).status, 401)
    assert.equal((await send(other.c, 'x', [{ id, kind: 'image', name: 'a' }])).status, 400)
  })

  test('التسجيل الصوتي يُفرَّغ ويصل نصه للمساعد', async () => {
    const { c } = await signIn(srv, 'voice@example.com')
    const id = uid()
    assert.equal((await upload(c, WEBM, 'audio/webm;codecs=opus', 'voice.webm', id)).status, 200)
    await send(c, '', [{ id, kind: 'audio', name: 'voice.webm', durationSec: 3 }])
    const s = await replied(c)
    assert.equal(s.messages[0].attachments[0].durationSec, 3)
    assert.match(JSON.stringify(srv.fake.ai.at(-1)!.body.input), /أبي دهان لغرفتين/)
  })

  test('ملف PDF يُقرأ، والرفع المكرر لا يكرر التخزين', async () => {
    const { c } = await signIn(srv, 'pdf@example.com')
    const id = uid()
    assert.equal((await upload(c, PDF, 'application/pdf', 'عرض.pdf', id)).status, 200)
    assert.equal((await upload(c, PDF, 'application/pdf', 'عرض.pdf', id)).status, 200)
    const file = await c.get('/files/' + id)
    assert.match(file.headers.get('content-disposition')!, /^attachment/)
    await send(c, 'لخص العرض', [{ id, kind: 'file', name: 'عرض.pdf' }])
    await replied(c)
    assert.ok(srv.fake.ai.some((a) => JSON.stringify(a.body).includes('input_file')))
  })

  test('يُرفض المتنكر والنوع غير المسموح والأكبر من ١٥ ميجابايت والرفع لحساب آخر', async () => {
    const { c, account } = await signIn(srv, 'bad@example.com')
    const html = new TextEncoder().encode('<html><script>alert(1)</script>')
    assert.equal((await upload(c, html, 'image/png', 'a.png')).status, 415)
    assert.equal((await upload(c, html, 'text/html', 'a.html')).status, 415)
    const big = new Uint8Array(15 * 1024 * 1024 + 1)
    big.set(PNG)
    assert.equal((await upload(c, big, 'image/png', 'big.png')).status, 413)
    assert.equal((await upload(c, PNG, 'image/png', 'a.png', '../x')).status, 400)
    c.use('someone-else')
    assert.equal((await upload(c, PNG, 'image/png', 'a.png')).status, 409)
    c.use(account.id)
  })

  test('الملفات تُحذف مع الحساب', async () => {
    const { c } = await signIn(srv, 'gone@example.com')
    const id = uid()
    await upload(c, PNG, 'image/png', 'a.png', id)
    const cookie = c.jar.get('tw_s')!
    assert.equal((await c.del('/account')).status, 204)
    c.jar.set('tw_s', cookie)
    assert.equal((await c.get('/files/' + id)).status, 401)
  })
})
