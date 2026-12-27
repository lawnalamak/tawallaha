/** The mail connector against a stand-in for the host's send_email binding. Nothing is sent. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emailMailer, type SendEmail } from './mail'
import { browser, fakeServer, EMAIL_A } from './testing'
import { createPartnerApi } from './api'

const message = { to: EMAIL_A, code: '482913', expiresAt: new Date(Date.now() + 600_000).toISOString() }
const FROM = 'login@mail.example'
type Sent = Parameters<SendEmail['send']>[0]

function provider(answer: () => Promise<unknown> = async () => ({ messageId: 'm1' })) {
  const sent: Sent[] = []
  const binding = {
    async send(m: Sent) {
      sent.push(m)
      return (await answer()) as { messageId: string }
    },
  }
  return { sent, binding }
}

test('one message goes to the address, with the code in the body and not in the subject', async () => {
  const { sent, binding } = provider()
  await emailMailer(binding, FROM).sendCode(message)
  assert.equal(sent.length, 1)
  const [mail] = sent
  assert.equal(mail.to, EMAIL_A)
  assert.deepEqual(mail.from, { email: FROM, name: 'تولاها' })
  for (const part of [mail.text, mail.html]) assert.ok(part.includes(message.code))
  assert.ok(!mail.subject.includes(message.code))
  assert.ok(mail.text.includes('10'), 'says how long it lasts')
  assert.ok(!/https?:\/\//.test(mail.text + mail.html), 'carries no link')
})

test('a missing binding or sender is a failure, not a quiet success', async () => {
  const { sent, binding } = provider()
  await assert.rejects(emailMailer(undefined, FROM).sendCode(message))
  await assert.rejects(emailMailer(binding, undefined).sendCode(message))
  await assert.rejects(emailMailer(binding, 'not-an-address').sendCode(message))
  assert.equal(sent.length, 0)
})

test('a refusal, an answer without an id, or no answer is a failure that repeats nothing secret', async () => {
  const failures = [
    provider(async () => {
      throw Object.assign(Error(`${EMAIL_A} ${message.code}`), { code: 'E_RATE_LIMIT_EXCEEDED' })
    }),
    provider(async () => ({})),
    provider(() => new Promise(() => {})),
  ]
  for (const { sent, binding } of failures) {
    await assert.rejects(emailMailer(binding, FROM, { timeoutMs: 20 }).sendCode(message), (e: Error) => {
      assert.ok(!e.message.includes(message.code) && !e.message.includes(EMAIL_A))
      return true
    })
    assert.equal(sent.length, 1, 'tried once, not again')
  }
})

test('through the API a sent message signs in, and a failed one says the service is unavailable', async () => {
  const server = fakeServer()
  for (const failing of [false, true]) {
    const { sent, binding } = provider(async () => {
      if (failing) throw Error('down')
      return { messageId: 'm1' }
    })
    const api = createPartnerApi({
      store: server.store,
      requests: server.registry,
      mailer: emailMailer(binding, FROM),
      origins: ['https://portal.test'],
      secret: 'test-only-secret',
    })
    const tab = browser({ ...server, api })
    const started = await tab.post('/auth/email/start', { email: failing ? 'b@demo.example' : EMAIL_A })
    assert.equal(started.status, failing ? 503 : 200)
    if (failing) continue
    const code = sent[0].text.match(/\d{6}/)![0]
    const result = await tab.post('/auth/email/verify', { challengeId: started.body.challengeId, code })
    assert.equal(result.body.outcome, 'signed_in')
  }
})
