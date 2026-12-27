import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { accountSchema, emailStartSchema, snapshotSchema } from '../../shared/contracts/personal'
import { defaults, server, signIn, type Server } from './api.harness'

describe('دخول البريد والجلسات', () => {
  let srv: Server
  before(async () => (srv = await server()))
  after(() => srv.stop())

  const codeFor = (email: string) =>
    /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]
  const wrong = (code: string) => (code === '000000' ? '111111' : '000000')

  test('يرسل رمزًا حقيقيًا بالبريد ويفتح جلسة بكوكي محمية', async () => {
    const c = srv.client()
    const start = await c.post('/auth/email/start', { email: 'Sara@Example.com', lang: 'ar' })
    assert.equal(start.status, 200, start.raw)
    emailStartSchema.parse(start.json)
    const mail = srv.fake.mail.at(-1)!
    assert.equal(mail.to, 'sara@example.com')
    assert.match(mail.text, /\d{6}/)
    assert.ok(!start.raw.includes(codeFor('sara@example.com')), 'الرمز لا يعود في الرد')

    assert.equal((await c.get('/snapshot')).status, 401)
    const verified = await c.post('/auth/email/verify', {
      challengeId: start.json.challengeId,
      code: codeFor('sara@example.com'),
    })
    assert.equal(verified.status, 200, verified.raw)
    const account = accountSchema.parse(verified.json.account)
    assert.equal(account.emailMasked, 'sa•••@example.com')
    assert.equal(account.phoneMasked, undefined)
    const cookie = verified.headers.getSetCookie().join(';')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Secure/)
    assert.match(cookie, /SameSite=Lax/)
    assert.match(cookie, /Path=\/api\/personal/)

    const snapshot = await c.get('/snapshot')
    assert.equal(snapshot.status, 200, snapshot.raw)
    const data = snapshotSchema.parse(snapshot.json)
    assert.equal(data.account?.id, account.id)
    assert.equal(data.messages.length, 0)
    assert.equal(data.sessions.length, 1)
    assert.equal(data.sessions[0].current, true)
    assert.equal(snapshot.headers.get('cache-control'), 'no-store')
  })

  test('الرمز لمرة واحدة، والحساب نفسه يعود بعد دخول جديد', async () => {
    const c = srv.client()
    const start = await c.post('/auth/email/start', { email: 'once@example.com', lang: 'en' })
    const body = { challengeId: start.json.challengeId, code: codeFor('once@example.com') }
    const first = await c.post('/auth/email/verify', body)
    assert.equal(first.status, 200)
    c.use(first.json.account.id)
    assert.equal((await srv.client().post('/auth/email/verify', body)).status, 410)
    assert.equal((await c.del('/session')).status, 204)
    assert.equal((await c.get('/snapshot')).status, 401)
  })

  test('محاولتا تحقق متزامنتان بالرمز نفسه تفتحان جلسة واحدة فقط', async () => {
    const email = 'parallel@example.com'
    const start = await srv.client().post('/auth/email/start', { email, lang: 'ar' })
    const input = { challengeId: start.json.challengeId, code: codeFor(email) }
    const answers = await Promise.all(
      [srv.client(), srv.client()].map((c) => c.post('/auth/email/verify', input)),
    )
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 410])
    assert.equal(answers.filter((a) => a.headers.getSetCookie().length).length, 1)
  })

  test('الرمز الخاطئ يُعد المحاولات ويقفل بعد الخامسة حتى للرمز الصحيح', async () => {
    const c = srv.client()
    const start = await c.post('/auth/email/start', { email: 'guess@example.com', lang: 'ar' })
    const code = codeFor('guess@example.com')
    const challengeId = start.json.challengeId
    for (const left of [4, 3, 2, 1]) {
      const r = await c.post('/auth/email/verify', { challengeId, code: wrong(code) })
      assert.equal(r.status, 400)
      assert.equal(r.json.attemptsLeft, left)
    }
    assert.equal((await c.post('/auth/email/verify', { challengeId, code: wrong(code) })).status, 429)
    assert.equal((await c.post('/auth/email/verify', { challengeId, code })).status, 429)
  })

  test('طلب رمز جديد قبل دقيقة مرفوض ولا يُرسل بريدًا ثانيًا', async () => {
    const c = srv.client()
    await c.post('/auth/email/start', { email: 'fast@example.com', lang: 'ar' })
    const count = srv.fake.mail.length
    const again = await c.post('/auth/email/start', { email: 'fast@example.com', lang: 'ar' })
    assert.equal(again.status, 429)
    assert.equal(srv.fake.mail.length, count)
  })

  test('حد لطلبات الرموز من العنوان الواحد', async () => {
    const c = srv.client()
    let status = 200
    let sent = 0
    for (; sent < 40 && status === 200; sent++)
      status = (await c.post('/auth/email/start', { email: `ip${sent}@example.com`, lang: 'ar' })).status
    assert.equal(status, 429)
    assert.ok(sent <= 21, 'توقف عند ' + sent)
  })

  test('الطلبات المغيّرة دون ترويسة التطبيق أو من أصل آخر مرفوضة', async () => {
    const { c } = await signIn(srv, 'csrf@example.com')
    assert.equal(
      (await c.call('DELETE', '/account', undefined, { 'x-tawallaha-client': '' })).status,
      403,
    )
    assert.equal(
      (await c.call('DELETE', '/account', undefined, { origin: 'https://evil.example' })).status,
      403,
    )
    assert.equal((await c.get('/snapshot')).status, 200)
  })

  test('الخروج والحذف دون رقم الحساب أو برقم غيره مرفوضان قبل أي تغيير', async () => {
    const { c, account } = await signIn(srv, 'bound@example.com')
    for (const path of ['/session', '/account'])
      for (const id of ['', 'acc_someone_else']) {
        const refused = await c.call('DELETE', path, undefined, { 'x-tawallaha-account': id })
        assert.equal(refused.status, 409, path + ' ' + id)
        assert.deepEqual(refused.headers.getSetCookie(), [], 'لا يمسح كوكي الجلسة')
      }
    const after = await c.get('/snapshot')
    assert.equal(after.json.account.id, account.id)
  })

  test('حذف حساب بجلسة منتهية لا يدّعي أنه تم', async () => {
    const { c } = await signIn(srv, 'gone@example.com')
    const stale = c.jar.get('tw_s')!
    assert.equal((await c.del('/session')).status, 204)
    c.jar.set('tw_s', stale)
    assert.equal((await c.del('/account')).status, 401)
  })

  test('خروج مؤجل لحساب سابق لا ينهي جلسة حساب آخر', async () => {
    const { c, account } = await signIn(srv, 'later@example.com')
    const leave = (id: string) => c.call('DELETE', '/session', undefined, { 'x-tawallaha-account': id })
    assert.equal((await leave('acc_someone_else')).status, 409)
    assert.equal((await c.get('/snapshot')).status, 200)
    assert.equal((await leave(account.id)).status, 204)
    assert.equal((await c.get('/snapshot')).status, 401)
  })

  test('كوكي مزورة لا تفتح حساب أحد', async () => {
    const { c, account } = await signIn(srv, 'victim@example.com')
    assert.equal((await c.get('/snapshot')).status, 200)
    const attacker = srv.client()
    attacker.jar.set('tw_s', account.id + '.' + 'a'.repeat(43))
    assert.equal((await attacker.get('/snapshot')).status, 401)
  })

  test('بريد غير صالح أو جسم فاسد لا يرسل شيئًا', async () => {
    const c = srv.client()
    const count = srv.fake.mail.length
    assert.equal((await c.post('/auth/email/start', { email: 'nope', lang: 'ar' })).status, 400)
    assert.equal((await c.post('/auth/email/start', {})).status, 400)
    assert.equal((await c.get('/nothing')).status, 404)
    assert.equal(srv.fake.mail.length, count)
  })
})

describe('بلا مزود بريد', () => {
  let srv: Server
  before(async () => {
    const { RESEND_API_KEY: _, ...rest } = defaults
    srv = await server(rest)
  })
  after(() => srv.stop())

  test('يرفض بوضوح ولا يدّعي الإرسال', async () => {
    const r = await srv.client().post('/auth/email/start', { email: 'a@example.com', lang: 'ar' })
    assert.equal(r.status, 422)
    assert.equal(r.json.error, 'email_unavailable')
  })
  test('الصحة تقول ما المفعّل فعلًا', async () => {
    const r = await srv.client().get('/health')
    assert.deepEqual(r.json, { ok: true, email: false, ai: true, whatsapp: false, providers: false })
  })
})

describe('سر المزودين دون جسر', () => {
  let srv: Server
  before(async () => (srv = await server({ ...defaults, PROVIDER_SECRET: 'local-test-only' })))
  after(() => srv.stop())

  test('لا يعلن جاهزية العروض: الجسر غير منفّذ', async () => {
    const r = await srv.client().get('/health')
    assert.equal(r.json.providers, false)
  })
})

describe('حساب المراجعة', () => {
  let srv: Server
  before(
    async () =>
      (srv = await server({ ...defaults, REVIEW_EMAIL: 'review@tawallaha.com', REVIEW_CODE: '482915' })),
  )
  after(() => srv.stop())

  test('رمز ثابت لهذا البريد وحده دون بريد مرسل، ومع بقاء حد المحاولات', async () => {
    const c = srv.client()
    const start = await c.post('/auth/email/start', { email: 'review@tawallaha.com', lang: 'en' })
    assert.equal(start.status, 200)
    assert.equal(srv.fake.mail.length, 0)
    const ok = await c.post('/auth/email/verify', {
      challengeId: start.json.challengeId,
      code: '482915',
    })
    assert.equal(ok.status, 200, ok.raw)

    const other = await c.post('/auth/email/start', { email: 'someone@example.com', lang: 'en' })
    const bad = await c.post('/auth/email/verify', {
      challengeId: other.json.challengeId,
      code: '482915',
    })
    assert.ok(bad.status === 400 || srv.fake.mail[0].text.includes('482915'))
  })
})
