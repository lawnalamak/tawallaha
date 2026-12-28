/**
 * TA-18: registering and signing in with a code Tawallaha sends on WhatsApp, entered on the same
 * page. The WhatsApp side here is a stand-in (phone-standin.testing.ts): nothing is sent anywhere.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PartnerError, workspace } from '../../shared/contracts/partner'
import { RESERVED_NUMBER } from '../../shared/contracts/partner/registration'
import { bindingPhone } from './phone'
import { phoneStandIn } from './phone-standin.testing'
import { browser, fakeServer, ORIGIN } from './testing'

const PHONE = '966500000021'
const profile = { type: 'company', name: 'ورشة الرمز', city: 'الرياض', service: 'تكييف', consent: true }
const account = {
  name: 'ورشة قائمة',
  city: 'جدة',
  service: 'سباكة',
  receiving: true,
  consentedAt: '2026-01-02T00:00:00.000Z',
}

type Tab = ReturnType<typeof browser>

function setup({ open = true, codes = true } = {}) {
  const wa = phoneStandIn(() => server.now(), { codes })
  const server = fakeServer(ORIGIN, open ? { phone: { proofs: wa, home: '/' } } : {})
  return { wa, server }
}
const send = (tab: Tab, body: object = {}) =>
  tab.post('/phone/code', { phone: PHONE, consent: true, ...body })
const verify = (tab: Tab, challengeId: string, code: string, register?: object) =>
  tab.post('/phone/code/verify', { challengeId, code, ...(register ? { register } : {}) })
/** The code the number's owner would read on WhatsApp. */
const lastCode = (wa: ReturnType<typeof phoneStandIn>) => wa.sent.at(-1)!.code
const wrong = (code: string) => (code === '000000' ? '111111' : '000000')

test('closed unless the host gives a source of codes', async () => {
  for (const options of [{ open: false }, { codes: false }]) {
    const { wa, server } = setup(options)
    const tab = browser(server)
    assert.deepEqual((await tab.get('/phone/availability')).body, { enabled: options.open ?? true })
    assert.equal((await send(tab)).status, 404)
    assert.equal((await verify(tab, 'c'.repeat(32), '123456')).status, 404)
    assert.equal(wa.sent.length, 0)
  }
  const { server } = setup()
  assert.deepEqual((await browser(server).get('/phone/availability')).body, {
    enabled: true,
    code: true,
  })
})

test('nothing is sent without permission, a real number and the portal as origin', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  for (const consent of [undefined, false, 'yes']) {
    const res = await tab.post('/phone/code', { phone: PHONE, consent })
    assert.deepEqual([res.status, res.body.error], [422, 'consent_required'])
  }
  assert.equal((await send(tab, { phone: 'abc' })).body.error, 'phone')
  assert.equal(
    (await tab.post('/phone/code', { phone: PHONE, consent: true }, { origin: 'https://x.test' }))
      .status,
    403,
  )
  assert.equal(wa.sent.length, 0)
})

test('the code goes to WhatsApp only, and the answer names the number it came from', async () => {
  const { wa, server } = setup()
  const tab = browser(server, '203.0.113.9')
  const res = await send(tab, { phone: '0500000021' })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.deepEqual(Object.keys(res.body).sort(), ['challengeId', 'expiresIn', 'from', 'resendIn'])
  assert.equal(res.body.from, RESERVED_NUMBER)
  // Seconds from the server's clock, so a wrong device clock cannot age the code.
  assert.deepEqual([res.body.expiresIn, res.body.resendIn], [600, 60])
  assert.ok(!JSON.stringify(res.body).includes(lastCode(wa)))
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(res.setCookie!.includes(flag))
  const [asked] = wa.asked
  assert.deepEqual([asked.phone, asked.consent], [PHONE, true])
  assert.ok(!asked.source.includes('203.0.113'))
  assert.ok(!tab.flow.includes(asked.state))
})

test('a new number registers on the same page, with no email and nothing assumed', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  const code = lastCode(wa)
  const res = await verify(tab, challengeId, code, profile)
  assert.deepEqual([res.status, res.body.existing], [200, false])
  await tab.whoAmI()
  const shown = workspace.parse((await tab.get('/workspace')).body)
  const { business } = shown
  assert.deepEqual(
    [business.name, business.type, business.contacts.whatsapp, shown.loginEmail],
    [profile.name, 'company', PHONE, null],
  )
  assert.deepEqual([business.receiving, business.consentAt], [false, null])
  assert.equal(business.verification.state, 'unverified')
  // The code is spent: it opens nothing a second time.
  const again = await verify(tab, challengeId, code)
  assert.deepEqual([again.status, again.body.error], [410, 'code_expired'])
})

test('a number with an account signs in to it as it is: nothing overwritten, none added', async () => {
  const { wa, server } = setup()
  wa.accounts.set(PHONE, account)
  const tab = browser(server)
  const first = (await send(tab)).body
  const res = await verify(tab, first.challengeId, lastCode(wa), profile)
  assert.equal(res.body.existing, true)
  await tab.whoAmI()
  const one = (await tab.get('/workspace')).body.business
  assert.deepEqual([one.name, one.coverage[0].city], [account.name, account.city])

  // Signing in later, without the registration form, reaches the same business.
  const other = browser(server, '203.0.113.2')
  const next = (await send(other)).body
  assert.equal((await verify(other, next.challengeId, lastCode(wa))).status, 200)
  await other.whoAmI()
  assert.equal((await other.get('/workspace')).body.business.id, one.id)
})

test('signing in with a number nobody registered opens nothing', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  const res = await verify(tab, challengeId, lastCode(wa))
  assert.deepEqual([res.status, res.body.error, res.setCookie], [404, 'no_partner', null])
  assert.equal(await tab.whoAmI(), null)
})

test('an account made by email is not merged, and its address cannot be taken', async () => {
  const { wa, server } = setup()
  const email = 'code-owner@demo.example'
  const byEmail = browser(server)
  const { challengeId } = (await byEmail.post('/auth/email/start', { email })).body
  await byEmail.post('/auth/email/verify', { challengeId, code: server.mailer.sent.at(-1)!.code })
  const made = await byEmail.post(
    '/auth/email/register',
    { ...profile, name: 'ورشة البريد', challengeId },
    { key: 'k' },
  )
  assert.equal(made.status, 200)

  server.clock.ahead += 61_000
  const tab = browser(server, '203.0.113.3')
  const sent = (await send(tab)).body
  assert.equal((await verify(tab, sent.challengeId, lastCode(wa), profile)).status, 200)
  await tab.whoAmI()
  const mine = (await tab.get('/workspace')).body
  assert.notEqual(mine.business.id, made.body.businessId)
  assert.equal(mine.loginEmail, null)

  const link = await tab.post('/auth/email/link', { email })
  assert.equal(link.status, 200)
  const taken = await tab.post('/auth/email/link/verify', {
    challengeId: link.body.challengeId,
    code: server.mailer.sent.at(-1)!.code,
  })
  assert.deepEqual([taken.status, taken.body.error], [409, 'email_taken'])
})

test('a wrong code, another browser and an old code open nothing', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  const code = lastCode(wa)
  const miss = await verify(tab, challengeId, wrong(code), profile)
  assert.deepEqual([miss.status, miss.body.error], [422, 'wrong_code'])
  assert.equal((await verify(tab, challengeId, '12', profile)).body.error, 'code_format')

  const stranger = browser(server, '203.0.113.4')
  const nothing = await verify(stranger, challengeId, code, profile)
  assert.deepEqual([nothing.status, nothing.body.error], [403, 'other_browser'])
  await send(stranger, { phone: '966500000022' })
  const own = await verify(stranger, challengeId, code, profile)
  assert.deepEqual([own.status, own.body.error], [403, 'other_browser'])
  assert.equal((await verify(tab, challengeId, code, profile)).status, 200)

  const late = browser(server, '203.0.113.5')
  const next = (await send(late, { phone: '966500000023' })).body
  server.clock.ahead += 11 * 60_000
  const old = await verify(late, next.challengeId, lastCode(wa), profile)
  assert.deepEqual([old.status, old.body.error], [410, 'code_expired'])
})

test('five wrong tries end a code', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  for (let i = 0; i < 5; i++) await verify(tab, challengeId, wrong(lastCode(wa)), profile)
  const res = await verify(tab, challengeId, lastCode(wa), profile)
  assert.deepEqual([res.status, res.body.error], [429, 'too_many_attempts'])
})

test('a registration that would not be accepted does not spend the code', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  for (const bad of [
    { ...profile, name: 'x1' },
    { ...profile, city: 'واحد اثنان ثلاثة اربعة' },
    { ...profile, type: 'club' },
    { ...profile, consent: false },
  ])
    assert.equal((await verify(tab, challengeId, lastCode(wa), bad)).status, 422)
  assert.equal(wa.verifications, 0)
  assert.equal((await verify(tab, challengeId, lastCode(wa), profile)).status, 200)
})

test('resending waits its minute, then replaces the code', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  const first = lastCode(wa)
  const soon = await send(tab, { challengeId })
  assert.deepEqual([soon.status, soon.body.error], [429, 'resend_wait'])
  server.clock.ahead += 61_000
  const again = await send(tab, { challengeId })
  assert.equal(again.status, 200)
  assert.equal(wa.sent.length, 2)
  if (first !== lastCode(wa))
    assert.equal((await verify(tab, again.body.challengeId, first, profile)).status, 422)
  assert.equal((await verify(tab, again.body.challengeId, lastCode(wa), profile)).status, 200)
})

test('switched off on the WhatsApp side: says so, and never claims a code went', async () => {
  const { wa, server } = setup()
  wa.disabled = true
  const tab = browser(server)
  // Refusals that sent nothing do not use up the number's allowance.
  for (let i = 0; i < 8; i++) {
    const res = await send(tab)
    assert.deepEqual([res.status, res.body.error], [503, 'code_disabled'])
  }
  assert.equal(wa.sent.length, 0)
  wa.disabled = false
  wa.noWhatsapp.add(PHONE)
  assert.equal((await send(tab)).body.error, 'no_whatsapp')
})

test('an unclear answer is not called sent, and asking again sends nothing twice', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  wa.lost = true
  const res = await send(tab)
  assert.deepEqual([res.status, res.body.error], [503, 'send_unconfirmed'])
  assert.ok(res.setCookie, 'the next try is the same browser to WhatsApp')
  wa.lost = false
  const again = await send(tab)
  assert.equal(again.status, 200)
  assert.equal(wa.sent.length, 1)
  assert.equal((await verify(tab, again.body.challengeId, lastCode(wa), profile)).status, 200)

  wa.down = true
  assert.equal((await send(tab, { phone: '966500000022' })).body.error, 'send_unconfirmed')
  assert.equal((await verify(tab, again.body.challengeId, '123456')).status, 503)
})

test('one number is sent at most five codes in an hour, whoever asks', async () => {
  const { wa, server } = setup()
  for (let i = 0; i < 5; i++) {
    server.clock.ahead += 61_000
    assert.equal((await send(browser(server, `203.0.113.${10 + i}`))).status, 200)
  }
  const sixth = await send(browser(server, '203.0.113.99'))
  assert.deepEqual([sixth.status, sixth.body.error], [429, 'send_limit'])
  assert.equal(wa.sent.length, 5)
  assert.equal((await send(browser(server), { phone: '966500000022' })).status, 200)
})

test('one source is limited across numbers', async () => {
  const { wa, server } = setup()
  const tab = browser(server, '203.0.113.50')
  let last
  for (let i = 0; i < 21; i++) last = await send(tab, { phone: `9665000001${10 + i}` })
  assert.deepEqual([last!.status, last!.body.error], [429, 'rate_limited'])
  assert.equal(wa.sent.length, 20)
})

test('a WhatsApp side that says less or more than the contract opens nothing', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  wa.sentAnswer = (a) => ({ ...a, code: '123456' })
  assert.equal((await send(tab)).body.error, 'send_unconfirmed')
  wa.sentAnswer = (a) => ({ ...a, accepted: false })
  assert.equal((await send(tab, { phone: '966500000022' })).body.error, 'send_unconfirmed')
  wa.sentAnswer = null

  for (const [i, answer] of [
    (h: any) => ({ ...h, account: undefined }),
    (h: any) => ({ ...h, token: 'extra' }),
    (h: any) => ({ ...h, proof: { ...h.proof, state: 'f'.repeat(64) } }),
  ].entries()) {
    wa.answer = answer
    const one = browser(server, `203.0.113.${60 + i}`)
    const { challengeId } = (await send(one, { phone: `96650000003${i}` })).body
    const res = await verify(one, challengeId, lastCode(wa), profile)
    assert.notEqual(res.status, 200)
    assert.equal(await one.whoAmI(), null)
  }
})

test('a code that did not come from Tawallaha’s own number is not called sent', async () => {
  const { wa, server } = setup()
  const others = ['966500000099', '966530999476', `+${RESERVED_NUMBER}`, '', undefined]
  for (const [i, from] of others.entries()) {
    wa.sentAnswer = (a) => ({ ...a, from })
    const res = await send(browser(server, `203.0.113.${70 + i}`), { phone: `96650000004${i}` })
    assert.deepEqual([res.status, res.body.error], [503, 'send_unconfirmed'], String(from))
    assert.equal(res.body.from, undefined)
  }
  // The same rule where the answer is first read, so no host can pass another number on.
  const answer = {
    accepted: true,
    challengeId: 'c'.repeat(32),
    from: '966500000099',
    expiresAt: 1,
    resendAt: 1,
  }
  const { code } = bindingPhone({ fetch: async () => Response.json(answer) }, { codes: true })
  await assert.rejects(code!.send({ state: 's', phone: PHONE, source: 'x', consent: true }))
})

test('each verify names the account its own cookie signs in, even two at once', async () => {
  const { wa, server } = setup()
  // Two tabs of one browser: the same flow cookie, two numbers.
  const tab = browser(server)
  const numbers = ['966500000051', '966500000052']
  const steps = []
  for (const phone of numbers) {
    const { challengeId } = (await send(tab, { phone })).body
    steps.push({ challengeId, code: lastCode(wa) })
  }
  const results = await Promise.all(
    steps.map((s, i) => verify(tab, s.challengeId, s.code, { ...profile, name: `ورشة ${'أب'[i]}` })),
  )
  const seen: string[] = []
  for (const [i, res] of results.entries()) {
    assert.equal(res.status, 200, JSON.stringify(res.body))
    const probe = browser(server)
    probe.cookie = res.setCookie!.split(';')[0]
    const session = await probe.whoAmI()
    assert.deepEqual(res.body.account, {
      businessId: session!.businessId,
      employeeId: session!.employeeId,
    })
    const shown = (await probe.get('/workspace')).body
    assert.equal(shown.business.contacts.whatsapp, numbers[i])
    seen.push(session!.businessId)
  }
  assert.notEqual(seen[0], seen[1])
})

test('one code verified twice at once opens one session and names one account', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const { challengeId } = (await send(tab)).body
  const code = lastCode(wa)
  const both = await Promise.all([1, 2].map(() => verify(tab, challengeId, code, profile)))
  const opened = both.filter((r) => r.status === 200)
  assert.equal(opened.length, 1)
  assert.equal(both.find((r) => r.status !== 200)!.body.account, undefined)
})

test('over the binding, codes are off unless the host asks for them', async () => {
  const calls: string[] = []
  const binding = (status: number, body: object) => ({
    fetch: async (url: string | URL | Request) => {
      calls.push(new URL(String(url)).pathname)
      return Response.json(body, { status })
    },
  })
  assert.equal(bindingPhone(binding(200, {})).code, undefined)
  const input = { state: 's', phone: PHONE, source: 'x', consent: true as const }
  for (const [error, code, message] of [
    ['disabled', 'unavailable', 'code_disabled'],
    ['resend_wait', 'rate_limited', 'resend_wait'],
    ['wrong_code', 'invalid', 'wrong_code'],
  ]) {
    const { code: codes } = bindingPhone(binding(409, { error }), { codes: true })
    await assert.rejects(
      codes!.send(input),
      (e) => e instanceof PartnerError && e.code === code && e.message === message,
    )
  }
  const { code: broken } = bindingPhone(binding(500, { error: 'disabled' }), { codes: true })
  await assert.rejects(
    broken!.verify({ state: 's', challengeId: 'c', code: '123456' }),
    (e) => !(e instanceof PartnerError),
  )
  assert.deepEqual([...new Set(calls)], ['/v1/partner/phone/code/send', '/v1/partner/phone/code/verify'])
})
