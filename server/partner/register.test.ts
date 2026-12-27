/** Registering by email against the original partner registry, played here by a stand-in. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { session, workspace, type Session } from '../../shared/contracts/partner'
import { browser, fakeServer, EMAIL_A, PHONE_A, type FakeServer } from './testing'

const NEW = 'new@demo.example'
const details = {
  type: 'establishment',
  name: 'ورشة البريد',
  city: 'الرياض',
  service: 'نجارة',
  consent: true,
}
const LIST = '/requests?bucket=all&sort=newest&search=&city=&branchId=&limit=20&offset=0'

type Tab = ReturnType<typeof browser>

/** Asks for a code, types it back, and returns what a registration has to carry. */
async function prove(server: FakeServer, tab: Tab, email = NEW) {
  const started = await tab.post('/auth/email/start', { email })
  assert.equal(started.status, 200)
  const code = server.mailer.sent.filter((m) => m.to === email).at(-1)!.code
  const { challengeId } = started.body
  const result = await tab.post('/auth/email/verify', { challengeId, code })
  return { challengeId: challengeId as string, result }
}

const register = (tab: Tab, challengeId: string, key = 'key-1', more: object = {}) =>
  tab.post('/auth/email/register', { ...details, challengeId, ...more }, { key })

const count = (server: FakeServer) => Object.keys(server.store.data().businesses).length
const answer = (r: { status: number; body: { error?: string } }) => [r.status, r.body?.error]

test('a new address registers with no phone and is signed in, unapproved and not receiving', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId, result } = await prove(server, tab)
  assert.deepEqual(result.body, { outcome: 'no_partner' })
  assert.equal(count(server), before)
  assert.equal(server.partners.partners.size, 0)

  const made = await register(tab, challengeId)
  assert.equal(made.status, 200)
  const signed = session.parse(made.body)
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(made.setCookie!.includes(flag))
  await tab.whoAmI()
  const shown = workspace.parse((await tab.get('/workspace')).body)
  assert.equal(shown.business.id, signed.businessId)
  assert.deepEqual(
    [shown.business.type, shown.business.name, shown.business.coverage[0].city, shown.business.fields],
    ['establishment', details.name, details.city, [details.service]],
  )
  assert.deepEqual(
    [shown.business.contacts.whatsapp, shown.business.contacts.email, shown.employees[0].phone],
    ['', '', ''],
  )
  assert.equal(shown.business.verification.state, 'unverified')
  assert.deepEqual([shown.business.consentAt, shown.business.receiving], [null, false])
  assert.equal(shown.loginEmail, NEW)
  assert.equal(server.partners.partners.size, 1)
  assert.equal(count(server), before + 1)
})

test('after signing out the same address goes straight back in, and no request source is asked', async () => {
  const server = fakeServer()
  const tab = browser(server)
  await register(tab, (await prove(server, tab)).challengeId)
  const first = (await tab.whoAmI()) as Session
  await tab.post('/session/end', {})

  const again = browser(server)
  assert.equal((await prove(server, again)).result.body.outcome, 'signed_in')
  assert.equal((await again.whoAmI())!.businessId, first.businessId)
  // Invitations travel by WhatsApp. A partner with no number has none, and the record is not asked.
  server.registry.down = true
  assert.deepEqual((await again.get(LIST)).body.items, [])
  assert.equal((await again.get('/dashboard')).status, 200)
  assert.equal((await again.get('/requests/req_biz_a_0')).status, 404)
})

test('without the partner registry nothing is created and nothing claims to have worked', async () => {
  const server = fakeServer(undefined, { withRegistry: false })
  const tab = browser(server)
  const before = count(server)
  const { challengeId, result } = await prove(server, tab)
  assert.equal(result.body.outcome, 'no_partner')
  for (const key of ['key-1', 'key-1']) {
    const tried = await register(tab, challengeId, key)
    assert.deepEqual(answer(tried), [503, 'unavailable'])
    assert.equal(tried.setCookie, null)
  }
  assert.equal(count(server), before)
  assert.equal(await tab.whoAmI(), null)
  // Partners already known still sign in.
  assert.equal((await prove(server, browser(server), EMAIL_A)).result.body.outcome, 'signed_in')
})

test('a registry that fails leaves nothing behind, and the same key succeeds once it answers', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId } = await prove(server, tab)
  server.partners.down = true
  assert.deepEqual(answer(await register(tab, challengeId)), [503, 'unavailable'])
  assert.equal(count(server), before)
  assert.equal(await tab.whoAmI(), null)
  server.partners.down = false
  assert.equal((await register(tab, challengeId)).status, 200)
  assert.equal(server.partners.partners.size, 1)
})

test('when the registry cannot be asked during sign-in, the code stays good for a retry', async () => {
  const server = fakeServer()
  const tab = browser(server)
  server.partners.down = true
  const { challengeId, result } = await prove(server, tab)
  assert.deepEqual(answer(result), [503, 'unavailable'])
  server.partners.down = false
  const code = server.mailer.sent.at(-1)!.code
  const retried = await tab.post('/auth/email/verify', { challengeId, code })
  assert.equal(retried.body.outcome, 'no_partner')
})

test('an answer lost after the registry wrote makes one partner when resent', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId } = await prove(server, tab)
  server.partners.loseReply = true
  assert.equal((await register(tab, challengeId)).status, 503)
  assert.equal(count(server), before)
  server.partners.loseReply = false
  assert.equal((await register(tab, challengeId)).status, 200)
  assert.equal(server.partners.partners.size, 1)
  assert.equal(count(server), before + 1)
})

test('a reply the browser never received is answered again for the same key and details only', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const { challengeId } = await prove(server, tab)
  const lost = { flow: tab.flow }
  const first = (await register(tab, challengeId)).body as Session
  tab.cookie = ''
  Object.assign(tab, lost)
  const again = await register(tab, challengeId)
  assert.equal(again.status, 200)
  assert.equal(again.body.businessId, first.businessId)
  assert.equal(server.partners.registerCalls, 1)
  for (const [key, more] of [
    ['key-2', {}],
    ['key-1', { name: 'اسم آخر' }],
  ] as const)
    assert.deepEqual(answer(await register(tab, challengeId, key, more)), [409, 'already_registered'])
})

test('signing out drops the proven address as well', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const { challengeId } = await prove(server, tab)
  await register(tab, challengeId)
  await tab.post('/session/end', {})
  assert.deepEqual(answer(await register(tab, challengeId)), [401, 'identity_expired'])
})

test('an address already registered is not registered twice', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId } = await prove(server, tab)
  await server.partners.register({
    ...details,
    type: 'company',
    consent: true,
    email: NEW,
    key: 'other',
  })
  assert.deepEqual(answer(await register(tab, challengeId)), [409, 'already_registered'])
  assert.equal(count(server), before)
  assert.equal(await tab.whoAmI(), null)
})

test('an address someone merely typed elsewhere reserves nothing and joins nothing', async () => {
  const server = fakeServer()
  // An older registry that still reports it: the portal pays no attention.
  server.partners.listed.add(NEW)
  const tab = browser(server)
  const before = count(server)
  const { challengeId, result } = await prove(server, tab)
  assert.deepEqual(result.body, { outcome: 'no_partner' })
  assert.equal((await register(tab, challengeId)).status, 200)
  assert.equal(count(server), before + 1)
  await tab.whoAmI()
  const shown = (await tab.get('/workspace')).body
  assert.deepEqual([shown.loginEmail, shown.business.contacts.whatsapp], [NEW, ''])
})

test('a partner the registry knows by this proven address is opened, not created again', async () => {
  const server = fakeServer()
  await server.partners.register({
    ...details,
    type: 'company',
    consent: true,
    email: NEW,
    key: 'other',
  })
  const tab = browser(server)
  const before = count(server)
  assert.equal((await prove(server, tab)).result.body.outcome, 'signed_in')
  assert.equal(count(server), before + 1)
  assert.equal(server.partners.registerCalls, 1)
  await tab.whoAmI()
  assert.equal((await tab.get('/workspace')).body.business.type, 'company')
})

test('an address the partner has since replaced does not take the account back', async () => {
  const server = fakeServer()
  const tab = browser(server)
  await register(tab, (await prove(server, tab)).challengeId)
  await tab.whoAmI()
  const linking = (await tab.post('/auth/email/link', { email: 'changed@demo.example' })).body
  const code = server.mailer.sent.at(-1)!.code
  const linked = await tab.post('/auth/email/link/verify', { challengeId: linking.challengeId, code })
  assert.equal(linked.status, 204)

  server.clock.ahead += 61_000
  const old = browser(server)
  const { challengeId, result } = await prove(server, old)
  assert.equal(result.body.outcome, 'no_partner')
  assert.deepEqual(answer(await register(old, challengeId, 'key-9')), [409, 'already_registered'])
  assert.equal(await old.whoAmI(), null)
  assert.equal((await tab.get('/workspace')).body.loginEmail, 'changed@demo.example')
})

test('a partner who came by phone cannot take the address of another registered partner', async () => {
  const server = fakeServer()
  await server.partners.register({
    ...details,
    type: 'company',
    consent: true,
    email: NEW,
    key: 'other',
  })
  const tab = browser(server)
  tab.cookie = (await server.api.sessionForVerifiedPhone(PHONE_A))!.split(';')[0]
  await tab.whoAmI()
  const linking = (await tab.post('/auth/email/link', { email: NEW })).body
  const code = server.mailer.sent.at(-1)!.code
  const linked = await tab.post('/auth/email/link/verify', { challengeId: linking.challengeId, code })
  assert.deepEqual(answer(linked), [409, 'email_taken'])
  assert.equal((await tab.get('/workspace')).body.loginEmail, EMAIL_A)
})

test('an answer outside the contract creates nothing', async () => {
  const good = {
    id: 'partner_9',
    email: NEW,
    type: 'company',
    name: 'ورشة',
    city: 'الرياض',
    service: 'نجارة',
  }
  for (const bad of [
    { ...good, email: 'other@demo.example' },
    { ...good, phone: '966500000009' },
    { ...good, id: 'no spaces allowed' },
  ]) {
    const server = fakeServer()
    const tab = browser(server)
    const before = count(server)
    const { challengeId } = await prove(server, tab)
    server.partners.register = async () => bad as never
    assert.deepEqual(answer(await register(tab, challengeId)), [503, 'unavailable'])
    assert.equal(count(server), before)
    assert.equal(await tab.whoAmI(), null)
  }
})

test('without a fresh proof, consent, clean fields, a key and the right origin nothing is asked', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  assert.deepEqual(answer(await register(tab, 'ch_none')), [401, 'identity_expired'])
  const { challengeId } = await prove(server, tab)
  assert.deepEqual(answer(await register(browser(server), challengeId)), [401, 'identity_expired'])
  assert.deepEqual(answer(await register(tab, 'ch_other')), [401, 'identity_expired'])
  assert.deepEqual(answer(await register(tab, challengeId, '')), [400, 'key_required'])
  for (const more of [
    { consent: false },
    { consent: undefined },
    { email: 'x@demo.example' },
    { phone: PHONE_A },
  ])
    assert.deepEqual(answer(await register(tab, challengeId, 'key-1', more)), [422, 'invalid'])
  for (const more of [{ name: 'ورشة ٩' }, { city: 'واحد اثنان ثلاثة أربعة' }])
    assert.deepEqual(answer(await register(tab, challengeId, 'key-1', more)), [422, 'short_field'])
  const foreign = await tab.post(
    '/auth/email/register',
    { ...details, challengeId },
    {
      key: 'key-1',
      origin: 'https://evil.example',
    },
  )
  assert.equal(foreign.status, 403)
  server.clock.ahead += 15 * 60_000 + 1
  assert.deepEqual(answer(await register(tab, challengeId)), [401, 'identity_expired'])
  assert.equal(server.partners.registerCalls, 0)
  assert.equal(count(server), before)
})

test('starting again withdraws the earlier proof', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const { challengeId } = await prove(server, tab)
  await tab.post('/auth/email/start', { email: 'second@demo.example' })
  assert.deepEqual(answer(await register(tab, challengeId)), [401, 'identity_expired'])
  assert.equal(server.partners.registerCalls, 0)
})

test('two registrations at once with one key make one partner and one business', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId } = await prove(server, tab)
  let release!: () => void
  server.partners.wait = new Promise<void>((done) => (release = done))
  const flow = tab.flow
  const both = Promise.all([
    register(tab, challengeId),
    register(Object.assign(browser(server), { flow }), challengeId),
  ])
  while (server.partners.registerCalls < 2) await new Promise((done) => setTimeout(done, 1))
  release()
  const [a, b] = await both
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.equal(a.body.businessId, b.body.businessId)
  assert.equal(count(server), before + 1)
})

test('two registrations at once with two keys: one wins', async () => {
  const server = fakeServer()
  const tab = browser(server)
  const before = count(server)
  const { challengeId } = await prove(server, tab)
  const flow = tab.flow
  const results = await Promise.all([
    register(tab, challengeId, 'key-1'),
    register(Object.assign(browser(server), { flow }), challengeId, 'key-2'),
  ])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  assert.equal(count(server), before + 1)
})
