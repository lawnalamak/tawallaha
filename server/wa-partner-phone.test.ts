// TA-18: the one-time proof of a partner's phone that the portal host turns into a session.
// It takes both the link sent to the phone and the browser that asked for it.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { A, B, world, until, type World } from './wa-partner-harness'

/** What the portal's `phone/start` answers one browser: a digest of that browser's own secret. */
const browser = (name: string) => createHash('sha256').update(name).digest('hex')
const RETURN = 'https://tawallaha.com/partner/v1/phone/return?proof='
const open = (t: TestContext, over: Record<string, string> = {}) => world(t, over)

async function ask(w: World, from: string, text: string) {
  const before = w.texts(from).length
  await w.say(from, text)
  await until(async () => w.texts(from).length > before, 'a reply to ' + text)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}

const start = (w: World, phone: string, name: string, source = 'src-' + name) =>
  w.call('partner/phone/start', { state: browser(name), phone, source })
const claim = (w: World, name: string, proof: string) =>
  w.call('partner/phone/claim', { state: browser(name), proof })

/** The ready-made message behind the link that start returns. */
const message = (link: string) => new URL(link).searchParams.get('text')!
const proofIn = (reply: string) => reply.split(RETURN)[1]?.match(/^[a-f0-9]{64}/)?.[0]

async function prove(w: World, phone: string, name: string) {
  const started = await start(w, phone, name)
  assert.equal(started.status, 200)
  const proof = proofIn(await ask(w, phone, message(started.body.link)))
  assert.ok(proof, 'a proof link reaches the phone')
  return proof
}

/** A partner who registered from the website and so has a saved account. */
async function join(w: World, phone: string, name: string, city: string) {
  const post = (url: string, fields: Record<string, string>, origin = 'https://pilot.example') =>
    w.mf.dispatchFetch(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    })
  const profile = { name, city, service: 'صيانة مكيفات' }
  const entered = await post(
    'https://pilot.example/partners/access',
    { ...profile, mode: 'join', save: 'yes', email: 'p' + phone + '@demo.example', phone },
    'https://tawallaha.com',
  )
  const chat = (await entered.text()).match(/https:\/\/wa.me\/966530999475\?text=[^"]+/)![0]
  const link = (await ask(w, phone, message(chat))).match(/https:\/\/pilot\.example\/partner\/\S+/)![0]
  assert.equal((await post(link, { ...profile, action: 'activate', agree: 'yes' })).status, 201)
}

test('TA-18 a proof opens one session, once', async (t) => {
  const w = await open(t)
  const started = await start(w, A, 'one')
  assert.equal(started.status, 200)
  assert.match(message(started.body.link), /^دخول شريك [a-f0-9]{32}$/)
  assert.ok(started.body.expiresAt > Date.now())
  const code = message(started.body.link)
  const reply = await ask(w, A, code)
  assert.match(reply, /نفس المتصفح/)
  const proof = proofIn(reply)!

  const first = await claim(w, 'one', proof)
  assert.equal(first.status, 200)
  // The body the portal's door takes. Nothing is saved about this number, so no account is claimed.
  assert.deepEqual(Object.keys(first.body).sort(), ['phone', 'proof'])
  assert.equal(first.body.phone, A)
  assert.equal(first.body.proof.state, browser('one'))
  assert.match(first.body.proof.id, /^[a-f0-9]{64}$/)
  assert.notEqual(first.body.proof.id, proof)
  const left = first.body.proof.expiresAt - Date.now()
  assert.ok(left > 0 && left <= 10 * 60_000)
  const again = await claim(w, 'one', proof)
  assert.deepEqual([again.status, again.body], [410, { error: 'expired' }])
  // The same message sent again proves nothing a second time.
  assert.equal(proofIn(await ask(w, A, code)), undefined)
})

test('TA-18 two numbers and two accounts never cross browsers', async (t) => {
  const w = await open(t)
  await join(w, A, 'ورشة أ', 'الرياض')
  await join(w, B, 'ورشة ب', 'جدة')
  const forA = await prove(w, A, 'browser-a')
  const forB = await prove(w, B, 'browser-b')
  assert.notEqual(forA, forB)

  for (const [name, proof] of [
    ['browser-b', forA],
    ['browser-a', forB],
    ['stranger', forA],
  ]) {
    const r = await claim(w, name, proof)
    assert.deepEqual([r.status, r.body], [403, { error: 'other_browser' }])
  }
  // A wrong browser does not use the proof up.
  const account = (name: string, city: string) => ({
    name,
    city,
    service: 'صيانة مكيفات',
    // WhatsApp invitations are closed, so no one is receiving requests through them.
    receiving: false,
    consentedAt: null,
  })
  const a = (await claim(w, 'browser-a', forA)).body
  const b = (await claim(w, 'browser-b', forB)).body
  assert.deepEqual([a.phone, a.account], [A, account('ورشة أ', 'الرياض')])
  assert.deepEqual([b.phone, b.account], [B, account('ورشة ب', 'جدة')])
  assert.notEqual(a.proof.id, b.proof.id)
})

test('TA-18 a code sent from another number proves nothing and is not used up', async (t) => {
  const w = await open(t)
  const started = await start(w, A, 'one')
  assert.equal(proofIn(await ask(w, B, message(started.body.link))), undefined)
  const proof = proofIn(await ask(w, A, message(started.body.link)))!
  assert.equal((await claim(w, 'one', proof)).body.phone, A)
})

test('TA-18 a phone owner lured by another browser gives that browser nothing', async (t) => {
  const w = await open(t)
  // Someone else starts with A's number and gets A to send the message.
  const theirs = await start(w, A, 'attacker')
  const proof = proofIn(await ask(w, A, message(theirs.body.link)))!
  // The link went to A's phone only, and A's browser is not the one that asked.
  assert.equal((await claim(w, 'victim', proof)).status, 403)
})

test('TA-18 overlapping claims open one session, and an old proof opens none', async (t) => {
  const w = await open(t)
  const proof = await prove(w, A, 'one')
  const body = { state: browser('one'), proof }
  const r = await w.gate.fetch('https://wa.internal/burst/partner/phone/claim', {
    method: 'POST',
    body: JSON.stringify([body, body, body, body]),
  })
  const statuses = ((await r.json()) as { status: number }[]).map((x) => x.status).sort()
  assert.deepEqual(statuses, [200, 410, 410, 410])

  const late = await prove(w, A, 'two')
  const access = w.named('access/11/22')
  const state = await w.raw(access, 'access')
  for (const p of Object.values<{ expires: number }>(state.proofs)) p.expires = Date.now() - 1
  await w.writeRaw(access, 'access', state)
  assert.equal((await claim(w, 'two', late)).status, 410)
})

test('TA-18 the proof routes are private, strict and bounded', async (t) => {
  const w = await open(t)
  for (const route of ['start', 'claim']) {
    const r = await w.mf.dispatchFetch('https://pilot.example/v1/partner/phone/' + route, {
      method: 'POST',
      body: '{}',
    })
    assert.equal(r.status, 404)
  }
  const good = { state: browser('x'), phone: A, source: 's' }
  for (const bad of [
    {},
    { ...good, state: 'short' },
    { ...good, phone: '+' + A },
    { ...good, phone: '0500000001' },
    { ...good, phone: '966530999475' },
    { ...good, source: '' },
    { ...good, name: 'extra' },
  ]) {
    const r = await w.call('partner/phone/start', bad)
    assert.deepEqual([r.status, r.body], [422, { error: 'invalid' }], JSON.stringify(bad))
  }
  assert.equal((await w.call('partner/phone/claim', { state: browser('x') })).status, 422)
  for (let i = 0; i < 20; i++) assert.equal((await start(w, A, 'n' + i, 'one-source')).status, 200)
  assert.equal((await start(w, A, 'n20', 'one-source')).status, 429)
  // Another source is not held back by it.
  assert.equal((await start(w, B, 'other', 'another-source')).status, 200)
})

test('TA-18 with the partner network off there is no proof to ask for', async (t) => {
  const w = await open(t, { PARTNER_NETWORK: 'off' })
  assert.equal((await start(w, A, 'one')).status, 503)
  assert.equal((await claim(w, 'one', 'a'.repeat(64))).status, 503)
})
