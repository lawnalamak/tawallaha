/**
 * TA-15: signing in by phone through phone/start, WhatsApp and phone/return. The WhatsApp side
 * here is a stand-in (phone-standin.testing.ts); wa-live.test.ts runs the real one.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspace } from '../../shared/contracts/partner'
import { phoneStandIn, STANDIN_LINK } from './phone-standin.testing'
import { browser, fakeServer, ORIGIN, type FakeServer } from './testing'

const HOME = '/partners/portal/'
const PHONE = '966500000007'
const account = {
  name: 'ورشة الجوال',
  city: 'الرياض',
  service: 'تكييف',
  receiving: false,
  consentedAt: null,
}

type Tab = ReturnType<typeof browser>

function setup({ open = true } = {}) {
  const wa = phoneStandIn()
  wa.accounts.set(PHONE, account)
  const server = fakeServer(ORIGIN, open ? { phone: { proofs: wa, home: HOME } } : {})
  return { wa, server }
}

/** Presses the button on the phone tab; returns what the person would send from their WhatsApp. */
async function start(tab: Tab, phone = '0500000007') {
  const res = await tab.post('/phone/start', { phone })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body.link.slice(STANDIN_LINK.length) as string
}

/** Opens the link WhatsApp sent back, as a browser navigating to it would. */
async function open(server: FakeServer, tab: Tab | null, proof: string) {
  const res = await server.api.handle(
    new Request(`${ORIGIN}/partner/v1/phone/return?proof=${proof}`, {
      headers: tab ? { Cookie: [tab.cookie, tab.flow].filter(Boolean).join('; ') } : {},
    }),
  )
  const set = res.headers.get('Set-Cookie')
  if (set && tab) tab.cookie = set.split(';')[0]
  return { status: res.status, to: res.headers.get('Location'), set }
}
const refusedTo = (reason: string) => `${HOME}#/login?phone=${reason}`

test('closed unless the host gives a source: no route, nobody asked, no screen for it', async () => {
  const { server } = setup({ open: false })
  const tab = browser(server)
  assert.deepEqual((await tab.get('/phone/availability')).body, { enabled: false })
  assert.equal((await tab.post('/phone/start', { phone: PHONE })).status, 404)
  assert.equal((await open(server, tab, 'a'.repeat(64))).status, 404)
})

test('a number proven on WhatsApp signs in the browser that asked, once', async () => {
  const { wa, server } = setup()
  const tab = browser(server, '203.0.113.9')
  assert.deepEqual((await tab.get('/phone/availability')).body, { enabled: true })
  const started = await tab.post('/phone/start', { phone: '0500000007' })
  assert.deepEqual(Object.keys(started.body).sort(), ['expiresAt', 'link'])
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(started.setCookie!.includes(flag))
  const [sent] = wa.started
  assert.equal(sent.phone, PHONE)
  assert.match(sent.source, /^[A-Za-z0-9_-]{1,128}$/)
  assert.ok(!sent.source.includes('203.0.113'), 'the address itself does not cross')
  // The state is a digest of the browser's secret, never the secret.
  assert.ok(!tab.flow.includes(sent.state))

  const proof = wa.prove(sent.state, PHONE)
  const back = await open(server, tab, proof)
  assert.deepEqual([back.status, back.to], [303, HOME])
  assert.ok(back.set!.startsWith('tw_partner=') && back.set!.includes('HttpOnly'))
  await tab.whoAmI()
  const shown = workspace.parse((await tab.get('/workspace')).body)
  assert.deepEqual(
    [shown.business.name, shown.business.contacts.whatsapp, shown.loginEmail],
    [account.name, PHONE, null],
  )

  const again = await open(server, tab, proof)
  assert.deepEqual([again.to, again.set], [refusedTo('proof_expired'), null])
  assert.ok(await tab.whoAmI(), 'the session already open stays')
})

test('a link preview or another browser gets nothing and spends nothing', async () => {
  const { wa, server } = setup()
  const mine = browser(server)
  const state = await start(mine)
  const proof = wa.prove(state, PHONE)

  for (const preview of [null, browser(server)]) {
    const res = await open(server, preview, proof)
    assert.deepEqual([res.to, res.set], [refusedTo('other_browser'), null])
  }
  assert.equal(wa.claims, 0, 'without a cookie WhatsApp is not asked')

  const other = browser(server)
  await start(other)
  assert.equal((await open(server, other, proof)).to, refusedTo('other_browser'))
  assert.equal((await open(server, mine, proof)).to, HOME)
})

test('an expired or malformed link opens nothing', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const state = await start(tab)
  const proof = wa.prove(state, PHONE)
  for (const bad of ['', 'short', 'A'.repeat(64), proof + 'x'])
    assert.equal((await open(server, tab, bad)).to, refusedTo('invalid'))
  assert.equal(wa.claims, 0)

  // The WhatsApp side says it is still good; the portal's own clock does not take its word.
  wa.answer = (h) => ({ ...h, proof: { ...h.proof, expiresAt: Date.now() - 1 } })
  assert.equal((await open(server, tab, proof)).to, refusedTo('proof_expired'))
  assert.equal(await tab.whoAmI(), null)
})

test('a number with no partner behind it is told so', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const state = await start(tab, '0500000009')
  const res = await open(server, tab, wa.prove(state, '966500000009'))
  assert.deepEqual([res.to, res.set], [refusedTo('no_partner'), null])
})

test('a WhatsApp side that is down, limiting or saying too much opens nothing', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const state = await start(tab)
  const proof = wa.prove(state, PHONE)

  wa.down = true
  assert.equal((await tab.post('/phone/start', { phone: PHONE })).status, 503)
  assert.equal((await open(server, tab, proof)).to, refusedTo('unavailable'))
  wa.down = false
  wa.limited = true
  assert.equal((await tab.post('/phone/start', { phone: PHONE })).status, 429)
  wa.limited = false
  wa.link = 'https://elsewhere.example/?text=x'
  assert.equal((await tab.post('/phone/start', { phone: PHONE })).status, 503)
  wa.link = null
  for (const answer of [
    (h: object) => ({ ...h, token: 'extra' }),
    (h: any) => ({ ...h, proof: { ...h.proof, state: 'f'.repeat(64) } }),
  ]) {
    wa.answer = answer
    const res = await open(server, tab, wa.prove(state, PHONE))
    assert.equal(res.set, null)
  }
  assert.equal((await tab.post('/phone/start', { phone: 'abc' })).status, 422)
  assert.equal(
    (await tab.post('/phone/start', { phone: PHONE }, { origin: 'https://x.test' })).status,
    403,
  )
})

test('signing in by phone never touches an account made by email', async () => {
  const { wa, server } = setup()
  const tab = browser(server)
  const email = 'new@demo.example'
  const started = await tab.post('/auth/email/start', { email })
  const { challengeId } = started.body
  await tab.post('/auth/email/verify', { challengeId, code: server.mailer.sent.at(-1)!.code })
  const made = await tab.post(
    '/auth/email/register',
    {
      type: 'company',
      name: 'ورشة البريد',
      city: 'الرياض',
      service: 'نجارة',
      consent: true,
      challengeId,
    },
    { key: 'k' },
  )
  assert.equal(made.status, 200)
  const byEmail = tab.cookie

  const state = await start(tab)
  assert.equal((await open(server, tab, wa.prove(state, PHONE))).to, HOME)
  await tab.whoAmI()
  const phone = (await tab.get('/workspace')).body
  assert.notEqual(phone.business.id, made.body.businessId)
  assert.equal(phone.loginEmail, null)

  // The browser's earlier session ended; the email account itself is as it was.
  const stale = browser(server)
  stale.cookie = byEmail
  assert.equal(await stale.whoAmI(), null)
  const again = browser(server)
  server.clock.ahead += 61_000
  await again.signIn(email)
  const kept = (await again.get('/workspace')).body
  assert.deepEqual([kept.business.id, kept.business.contacts.whatsapp], [made.body.businessId, ''])
})
