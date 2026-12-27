/**
 * تعطل مزود البريد وعودته، على الخادم الحقيقي محليًا (workerd). البريد وحده بديل محلي.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { defaults, server, type Server } from './api.harness'

const codeIn = (text: string) => /\d{6}/.exec(text)![0]

describe('البريد يتعطل ثم يعود', () => {
  let srv: Server
  before(async () => (srv = await server(defaults)))
  after(() => srv.stop())
  const start = (c: ReturnType<Server['client']>, email: string) =>
    c.post('/auth/email/start', { email, lang: 'ar' })

  test('المحاولات أثناء التعطل لا تُحتسب على العنوان، ويدخل فور العودة', async () => {
    const c = srv.client()
    srv.fake.mailDown = true
    // أكثر من حد الرموز في الساعة (٥): لو احتُسبت لانقلب الرد إلى 429.
    for (let i = 0; i < 7; i++) {
      const down = await start(c, 'back@example.com')
      assert.equal(down.status, 422)
      assert.equal(down.json.error, 'email_unavailable')
    }
    srv.fake.mailDown = false
    const up = await start(c, 'back@example.com')
    assert.equal(up.status, 200)
    const code = codeIn(srv.fake.mail.at(-1)!.text)
    const verified = await c.post('/auth/email/verify', { challengeId: up.json.challengeId, code })
    assert.equal(verified.status, 200)
  })

  test('«أعد الإرسال» أثناء التعطل لا يبطل الرمز الذي وصل قبله', async () => {
    const c = srv.client()
    const first = await start(c, 'kept@example.com')
    assert.equal(first.status, 200)
    const code = codeIn(srv.fake.mail.at(-1)!.text)
    // لا يُقبل طلب رمز جديد قبل دقيقة.
    await new Promise((done) => setTimeout(done, 61_000))
    srv.fake.mailDown = true
    assert.equal((await start(c, 'kept@example.com')).status, 422)
    srv.fake.mailDown = false
    const verified = await c.post('/auth/email/verify', {
      challengeId: first.json.challengeId,
      code,
    })
    assert.equal(verified.status, 200, JSON.stringify(verified.json))
  })
})
