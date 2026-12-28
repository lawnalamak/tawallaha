import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { linkStartSchema, linkStatusSchema, snapshotSchema } from '../../shared/contracts/personal'
import { defaults, ORIGIN, server, signIn, type Client, type Server } from './api.harness'

const SECRET = 'test-link-secret'
const PHONE = '+966501234567'

/** ما يرسله خادم واتساب بعد وصول رسالة من العميل. */
function inbound(srv: Server, from: string, text: string, at = Date.now(), secret = SECRET) {
  const body = JSON.stringify({ from, text, at })
  return srv.mf.dispatchFetch(ORIGIN + '/api/personal/internal/whatsapp/verify', {
    method: 'POST',
    headers: {
      'x-tawallaha-signature': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
    },
    body,
  })
}
const start = async (c: Client, phone = PHONE) => {
  const response = await c.post('/link', { phone })
  assert.equal(response.status, 200, response.raw)
  return linkStartSchema.parse(response.json)
}
const status = async (c: Client, id: string) => linkStatusSchema.parse((await c.get('/link/' + id)).json)
const reply = async (response: Awaited<ReturnType<typeof inbound>>) =>
  (await response.json()) as { handled: boolean; reply?: string }

describe('ربط الجوال قبل ضبطه', () => {
  let srv: Server
  before(async () => (srv = await server()))
  after(() => srv.stop())

  test('يقول الخادم إنه غير متاح ولا يصدر رمزًا', async () => {
    const response = await srv.client().post('/link', { phone: PHONE })
    assert.equal(response.status, 422)
    assert.equal(response.json.error, 'whatsapp_unavailable')
    assert.equal((await inbound(srv, '966501234567', 'TW-AAAAAAAA')).status, 404)
    assert.equal(((await srv.client().get('/health')).json as any).whatsapp, false)
  })
})

describe('ربط الجوال عبر واتساب', () => {
  let srv: Server
  before(
    async () => (srv = await server({ ...defaults, WA_LINK_SECRET: SECRET, WA_NUMBER: '966500000000' })),
  )
  after(() => srv.stop())

  test('لا دخول إلا برسالة موقعة من الرقم نفسه ثم تأكيد صريح، ولمرة واحدة', async () => {
    const c = srv.client()
    const link = await start(c)
    assert.match(link.code, /^TW-[A-Z2-9]{8}$/)
    assert.equal(link.waUrl, 'https://wa.me/966500000000?text=' + link.code)
    assert.equal((await status(c, link.linkId)).state, 'pending')

    assert.equal((await inbound(srv, '966501234567', link.code, Date.now(), 'wrong')).status, 403)
    assert.equal((await inbound(srv, '966501234567', link.code, Date.now() - 600_000)).status, 403)

    const stranger = await reply(await inbound(srv, '966509999999', 'نعم ' + link.code))
    assert.equal(stranger.handled, true)
    assert.match(stranger.reply!, /رقم آخر/)
    assert.equal((await status(c, link.linkId)).state, 'pending')

    const asked = await reply(await inbound(srv, '966501234567', link.code))
    assert.match(asked.reply!, new RegExp('نعم ' + link.code))
    assert.equal((await status(c, link.linkId)).state, 'pending')

    const done = await reply(await inbound(srv, '966501234567', 'نعم ' + link.code.toLowerCase()))
    assert.match(done.reply!, /تم/)

    // جهاز آخر يعرف رقم الربط لا يأخذ الجلسة.
    assert.equal((await status(srv.client(), link.linkId)).state, 'expired')

    const verified = await status(c, link.linkId)
    assert.equal(verified.state, 'verified')
    assert.equal(verified.state === 'verified' && verified.account.phoneMasked, '•••• 4567')
    assert.equal(snapshotSchema.parse((await c.get('/snapshot')).json).account?.verified, true)
    assert.equal((await status(c, link.linkId)).state, 'expired')
  })

  test('رسالة عادية لا يلتقطها الربط', async () => {
    assert.deepEqual(await reply(await inbound(srv, '966501234567', 'أبي دهان')), {
      handled: false,
    })
    const unknown = await reply(await inbound(srv, '966501234567', 'TW-ZZZZZZZZ'))
    assert.match(unknown.reply!, /انتهى/)
  })

  test('الرقم نفسه يعود لحسابه، ولا يُدمج مع حساب البريد، وحذفه يفصله', async () => {
    const phone = '+966502222222'
    const sign = async (c: Client) => {
      const link = await start(c, phone)
      await inbound(srv, '966502222222', link.code)
      await inbound(srv, '966502222222', 'نعم ' + link.code)
      const result = await status(c, link.linkId)
      assert.equal(result.state, 'verified')
      return result.state === 'verified' ? result.account.id : ''
    }
    const email = await signIn(srv, 'both@example.com')
    const first = srv.client()
    const id = await sign(first)
    assert.notEqual(id, email.account.id)
    assert.equal(await sign(srv.client()), id)
    first.use(id)
    assert.equal((await first.del('/account')).status, 204)
    assert.notEqual(await sign(srv.client()), id)
  })

  test('حد لطلبات الربط على الرقم الواحد، ورقم غير صحيح مرفوض', async () => {
    assert.equal((await srv.client().post('/link', { phone: '12' })).status, 400)
    for (let i = 0; i < 5; i++) await start(srv.client(), '+966503333333')
    assert.equal((await srv.client().post('/link', { phone: '+966503333333' })).status, 429)
  })
})

test('Link stays with the initiating email session, refuses takeover and releases on deletion', async (t) => {
  const srv = await server({ ...defaults, WA_LINK_SECRET: SECRET, WA_NUMBER: '966500000000' })
  t.after(() => srv.stop())
  const a = await signIn(srv, 'one@example.com'),
    b = await signIn(srv, 'two@example.com')
  const phone = '+966509876543'
  await a.c.post('/commands', { id: crypto.randomUUID(), type: 'account.profile', name: 'Owner' })
  const confirm = async (c: Client) => {
    const l = await start(c, phone)
    await inbound(srv, phone, 'نعم ' + l.code, Date.now() - 1000)
    assert.equal((await status(c, l.linkId)).state, 'pending')
    await inbound(srv, phone, 'نعم ' + l.code)
    return l
  }
  const l = await confirm(a.c)
  const old = a.c.jar.get('tw_s')!
  a.c.jar.set('tw_s', b.c.jar.get('tw_s')!)
  assert.equal((await status(a.c, l.linkId)).state, 'expired')
  a.c.jar.set('tw_s', old)
  const result = await Promise.all([status(a.c, l.linkId), status(a.c, l.linkId)])
  assert.equal(result.filter((s) => s.state === 'verified').length, 1)
  assert.equal(a.c.jar.get('tw_s'), old)
  assert.equal((await a.c.get('/snapshot')).json.account.name, 'Owner')
  assert.equal((await status(b.c, (await confirm(b.c)).linkId)).state, 'conflict')
  assert.equal((await b.c.get('/snapshot')).json.account.phoneMasked, undefined)
  const other = srv.client()
  const login = await status(other, (await confirm(other)).linkId)
  assert.equal(login.state === 'verified' && login.account.id, a.account.id)
  assert.equal((await a.c.del('/account')).status, 204)
  assert.equal((await other.get('/snapshot')).status, 401)
  const relink = await status(b.c, (await confirm(b.c)).linkId)
  assert.equal(relink.state === 'verified' && relink.account.id, b.account.id)
})

test('Guest linking clears only a revoked cookie and refuses to replace a live account', async (t) => {
  const srv = await server({ ...defaults, WA_LINK_SECRET: SECRET, WA_NUMBER: '966500000000' })
  t.after(() => srv.stop())
  const owner = await signIn(srv, 'owner@example.com')
  const guest = srv.client()
  guest.jar.set('tw_s', owner.c.jar.get('tw_s')!)
  assert.equal((await guest.post('/link', { phone: PHONE })).status, 409)
  assert.equal(guest.jar.get('tw_s'), owner.c.jar.get('tw_s'))
  assert.equal((await owner.c.del('/session')).status, 204)
  const link = await start(guest)
  assert.equal(guest.jar.has('tw_s'), false)
  assert.equal((await status(guest, link.linkId)).state, 'pending')
  await inbound(srv, PHONE, link.code)
  await inbound(srv, PHONE, 'نعم ' + link.code)
  const verified = await status(guest, link.linkId)
  assert.equal(verified.state, 'verified')
  if (verified.state === 'verified') assert.notEqual(verified.account.id, owner.account.id)
})
