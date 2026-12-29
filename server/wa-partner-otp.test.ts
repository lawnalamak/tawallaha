import { payload, phoneOrigin, phonePrefix, signature } from '../shared/phone-transport'
// TA-23: a sign-in code that Tawallaha itself sends in an approved Authentication template.
// Closed unless both switches are set. Meta is simulated: nothing leaves the machine.
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { phoneCodeProof, phoneCodeSent, phoneHandoff } from './wa-partner-otp.fixtures'
import { A, B, OUTSIDE, world, until, sleep, type World } from './wa-partner-harness'

const WORKER = 'https://pilot.example'
const SITE = 'https://tawallaha.com'
const ENDPOINT = WORKER + '/partners/access'
const ON = {
  PARTNER_OTP: 'on',
  PARTNER_OTP_TEMPLATE: 'tawallaha_login_code',
  PARTNER_OTP_SENDER_ID: '22',
}
const open = (t: TestContext, over: Record<string, string> = {}) => world(t, { ...ON, ...over })

const post = (
  w: World,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  url = ENDPOINT,
) =>
  w.mf.dispatchFetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  })

const profile = { name: 'ورشة النور', city: 'الرياض', service: 'صيانة مكيفات' }
/** The box that asks for the code, ticked. */
const AGREED = { code_consent: 'yes' }
const join = (phone: string, email = '') => ({
  ...profile,
  ...AGREED,
  mode: 'join',
  save: 'yes',
  phone,
  email,
})
const login = (phone: string, email = '') => ({ ...AGREED, mode: 'login', phone, email })

type Template = {
  to: string
  type: string
  template: {
    name: string
    language: { code: string }
    components: { type: string; sub_type?: string; index?: string; parameters: { text: string }[] }[]
  }
}
const templates = (w: World, to?: string) =>
  (w.sent as unknown as Template[]).filter((m) => m.type === 'template' && (!to || m.to === to))
const codeSentTo = (w: World, to: string) =>
  templates(w, to).at(-1)!.template.components[0].parameters[0].text
const wrong = (code: string) => String((Number(code) + 1) % 1000000).padStart(6, '0')

const book = (w: World) => w.named('access/11/22')
const access = (w: World) => w.raw(book(w), 'access')
/** Lets the next send to a number happen now, without waiting out the minute between sends. */
async function skipCooldown(w: World) {
  const state = await access(w)
  for (const key of Object.keys(state.limits)) if (key.startsWith('otp-wait/')) delete state.limits[key]
  await w.writeRaw(book(w), 'access', state)
}

/** The web form's first step, as one browser. */
async function begin(w: World, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const r = await post(w, fields, headers)
  const html = await r.text()
  const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? ''
  return { status: r.status, html, cookie, headers: r.headers }
}
const enter = (w: World, cookie: string, code: string, origin = WORKER) =>
  post(w, { mode: 'code', code }, { origin, cookie })
/** Signs in and returns the private page it redirects to. */
async function signIn(w: World, phone: string, fields: Record<string, string>) {
  const started = await begin(w, fields)
  assert.equal(started.status, 200, started.html)
  const r = await enter(w, started.cookie, codeSentTo(w, phone))
  assert.equal(r.status, 303, await r.clone().text())
  return r.headers.get('location')!
}

async function say(w: World, from: string, text: string) {
  const before = w.texts(from).length
  await w.say(from, text)
  await until(async () => w.texts(from).length > before, 'a reply to ' + text)
  await w.settle(from)
  return w.texts(from).slice(before).join('\n')
}

const state = (name: string) => createHash('sha256').update(name).digest('hex')
const start = (w: World, phone: string, name: string) =>
  w.call('partner/phone/start', { state: state(name), phone, source: 'src-' + name })
const claim = (w: World, name: string, proof: string) =>
  w.call('partner/phone/claim', { state: state(name), proof })
// The portal's code routes, as one browser named `name`.
const send = (w: World, phone: string, name: string, extra: object = {}) =>
  w.call('partner/phone/code/send', {
    state: state(name),
    phone,
    source: 'src-' + name,
    consent: true,
    ...extra,
  })
const verify = (w: World, name: string, challengeId: string, code: string, register?: object) =>
  w.call('partner/phone/code/verify', {
    state: state(name),
    challengeId,
    code,
    ...(register ? { register } : {}),
  })
const business = { type: 'company', name: 'ورشة النور', city: 'الرياض', service: 'صيانة مكيفات' }
/** A code asked for and typed, as the portal does it. */
async function prove(w: World, phone: string, name: string, register?: object) {
  const asked = await send(w, phone, name)
  assert.equal(asked.status, 200, JSON.stringify(asked.body))
  return verify(w, name, asked.body.challengeId, codeSentTo(w, phone), register)
}
/** Lets the minute before a new code may be asked for pass. */
async function age(w: World, name: string) {
  const held = await access(w)
  const code = held.codes[state(name)]
  if (code) code.resendAt = Date.now() - 1
  await w.writeRaw(book(w), 'access', held)
  await skipCooldown(w)
}
const refusal = async (r: ReturnType<typeof send>, status: number, error: string) => {
  const answer = await r
  assert.deepEqual([answer.status, answer.body], [status, { error }])
}

test('TA-23 closed by default: no template, and the earlier ready-message sign-in stays', async (t) => {
  const settings: Record<string, string>[] = [
    {},
    { PARTNER_OTP: 'on' },
    { PARTNER_OTP_TEMPLATE: 'tawallaha_login_code' },
    { ...ON, PARTNER_OTP: 'true' },
    { ...ON, PARTNER_OTP_TEMPLATE: 'Bad Name' },
  ]
  for (const over of settings) {
    const w = await world(t, over)
    const page = await begin(w, join(A, 'name@example.org'))
    assert.match(page.html, /https:\/\/wa\.me\/966530999475\?text=/, JSON.stringify(over))
    assert.equal(page.cookie, '')
    const portal = await start(w, A, 'one')
    assert.match(new URL(portal.body.link).searchParams.get('text')!, /^دخول شريك [a-f0-9]{32}$/)
    assert.equal((await claim(w, 'one', '123456')).status, 422)
    await refusal(send(w, A, 'one'), 403, 'disabled')
    await refusal(verify(w, 'one', 'a'.repeat(32), '123456'), 403, 'disabled')
    // The code step does not exist while closed.
    assert.equal((await enter(w, '__Host-tw_flow=' + 'a'.repeat(64), '123456')).status, 403)
    assert.equal(templates(w).length, 0)
  }
})

test('TA-23 the email is optional in both sign-in flows', async (t) => {
  const w = await world(t)
  assert.equal((await post(w, join(A))).status, 200)
  assert.equal((await post(w, login(A))).status, 200)
  // One that is typed must still be an address.
  assert.equal((await post(w, join(A, 'bad'))).status, 400)
})

test('TA-23 a code goes to the number in the template and signs in that browser once', async (t) => {
  const w = await open(t)
  const started = await begin(w, join('+' + A))
  assert.equal(started.status, 200)
  assert.equal(templates(w).length, 1)
  const [sent] = templates(w, A)
  assert.equal(sent.template.name, 'tawallaha_login_code')
  assert.equal(sent.template.language.code, 'ar')
  const code = codeSentTo(w, A)
  assert.match(code, /^\d{6}$/)
  // The copy-code button carries the same code, as Authentication templates require.
  assert.deepEqual(sent.template.components[1], {
    type: 'button',
    sub_type: 'url',
    index: '0',
    parameters: [{ type: 'text', text: code }],
  })
  assert.doesNotMatch(started.html, new RegExp(code + '|' + A))
  assert.match(started.html, /name="code"/)
  const set = started.headers.get('set-cookie')!
  for (const attribute of [/^__Host-tw_flow=[a-f0-9]{64};/, /HttpOnly/, /Secure/, /SameSite=Strict/])
    assert.match(set, attribute)
  // A page that sends no referrer would send its own form with `Origin: null`.
  assert.equal(started.headers.get('referrer-policy'), 'same-origin')

  const r = await enter(w, started.cookie, code)
  assert.equal(r.status, 303)
  const link = r.headers.get('location')!
  assert.match(link, /^https:\/\/pilot\.example\/partner\/[a-f0-9]+\/[a-f0-9]{32}$/)
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
  const saved = await w.raw(w.room(A), 'partner-account')
  assert.deepEqual(Object.keys(saved).sort(), ['city', 'expires', 'name', 'service'])
  const dashboard = await w.mf.dispatchFetch(link)
  assert.equal(dashboard.status, 200)
  assert.match(await dashboard.text(), /ورشة النور/)
  // Receiving requests needs a chat that is open, which a template does not open.
  const activate = await post(
    w,
    { ...profile, action: 'activate', agree: 'yes' },
    { origin: WORKER },
    link,
  )
  assert.equal(activate.status, 409)
  assert.match(await activate.text(), /أرسل لتولاها/)
  assert.equal((await enter(w, started.cookie, code)).status, 400)
})

test('TA-23 the first message after signing in is welcomed, and only that one', async (t) => {
  const w = await open(t)
  await signIn(w, A, join(A))
  const first = await say(w, A, 'السلام عليكم')
  assert.match(first, /شركاء تولاها/)
  assert.doesNotMatch(await say(w, A, 'السلام عليكم'), /شركاء تولاها/)
  // Someone who signed in to nothing is not welcomed.
  assert.doesNotMatch(await say(w, B, 'السلام عليكم'), /شركاء تولاها/)
})

test('TA-23 five wrong entries end the code', async (t) => {
  const w = await open(t)
  const started = await begin(w, join(A))
  const code = codeSentTo(w, A)
  for (let i = 0; i < 5; i++) assert.equal((await enter(w, started.cookie, wrong(code))).status, 400)
  const r = await enter(w, started.cookie, code)
  assert.equal(r.status, 400)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
})

test('TA-23 the code opens nothing outside the browser and the page that asked', async (t) => {
  const w = await open(t)
  const mine = await begin(w, join(A))
  const code = codeSentTo(w, A)
  const theirs = await begin(w, join(B))
  assert.equal(
    (await enter(w, theirs.cookie, code === codeSentTo(w, B) ? wrong(code) : code)).status,
    400,
  )
  assert.equal((await post(w, { mode: 'code', code }, { origin: WORKER })).status, 400)
  assert.equal((await enter(w, mine.cookie, code, SITE)).status, 403)
  assert.equal((await enter(w, mine.cookie, code, 'https://untrusted.example')).status, 403)
  assert.equal((await enter(w, mine.cookie, code)).status, 303)
})

test('TA-23 an old code is refused', async (t) => {
  const w = await open(t)
  const started = await begin(w, join(A))
  const stored = await access(w)
  for (const c of Object.values<{ expires: number }>(stored.codes)) c.expires = Date.now() - 1
  await w.writeRaw(book(w), 'access', stored)
  assert.equal((await enter(w, started.cookie, codeSentTo(w, A))).status, 400)
})

test('TA-23 sends are limited per number and in total', async (t) => {
  const w = await open(t)
  assert.equal((await begin(w, join(A))).status, 200)
  // Under a minute later, from either door.
  assert.equal((await begin(w, join(A))).status, 429)
  await refusal(send(w, A, 'one'), 429, 'resend_wait')
  for (let i = 0; i < 4; i++) {
    await skipCooldown(w)
    assert.equal((await send(w, A, 'n' + i)).status, 200)
  }
  await skipCooldown(w)
  await refusal(send(w, A, 'late'), 429, 'send_limit')
  assert.equal(templates(w).length, 5)

  // The total across numbers bounds the cost a script could run up.
  const held = await access(w)
  held.limits['otp-all'] = { until: Date.now() + 60_000, count: 60 }
  await w.writeRaw(book(w), 'access', held)
  await refusal(send(w, B, 'two'), 429, 'rate_limited')
  assert.equal(templates(w, B).length, 0)
})

test('TA-23 the pilot audience bounds who is sent a code', async (t) => {
  const w = await open(t)
  await refusal(send(w, OUTSIDE, 'one'), 403, 'disabled')
  // A send that failed still counts against the number.
  assert.equal((await begin(w, join(OUTSIDE))).status, 429)
  await skipCooldown(w)
  assert.equal((await begin(w, join(OUTSIDE))).status, 503)
  assert.equal(templates(w).length, 0)
})

test('TA-23 a template Meta refuses leaves no code behind, and is not called sent', async (t) => {
  const w = await open(t)
  w.refuse(A, 400)
  const page = await begin(w, join(A))
  assert.equal(page.status, 503)
  assert.doesNotMatch(page.html, /أرسلنا|name="code"/)
  assert.deepEqual((await access(w)).codes, {})
  w.refuse(B, 400)
  await refusal(send(w, B, 'one'), 403, 'disabled')
  assert.equal(templates(w).length, 0)
  await sleep(100)
  assert.match(w.logs.join(''), /wa_code_rejected 400/)
})

test('TA-23 an unconfirmed send is never called sent, and is not sent twice', async (t) => {
  const w = await open(t)
  w.refuse(A, 500)
  const first = await send(w, A, 'one')
  assert.equal(first.status, 503)
  assert.equal(first.body?.accepted, undefined)
  // Nothing more goes out within the minute, and it is still not claimed as sent.
  await refusal(send(w, A, 'one'), 429, 'resend_wait')
  // The web page says it could not confirm, and takes the code in case it arrived.
  w.refuse(B, 500)
  const page = await begin(w, join(B))
  assert.equal(page.status, 200)
  assert.match(page.html, /ما تأكدنا/)
  assert.doesNotMatch(page.html, /أرسلنا/)
  assert.match(page.html, /name="code"/)
})

test('TA-23 the portal sends and verifies through the TA-PARTNER-18 contract, once', async (t) => {
  const w = await open(t)
  const before = Date.now()
  const asked = await send(w, A, 'one')
  assert.equal(asked.status, 200)
  assert.ok(phoneCodeSent(asked.body), JSON.stringify(asked.body))
  const { challengeId, from, expiresAt, resendAt } = asked.body
  assert.equal(from, '966530999475')
  assert.ok(expiresAt >= before + 9 * 60_000 && expiresAt <= Date.now() + 10 * 60_000)
  assert.ok(resendAt >= before + 59_000 && resendAt <= Date.now() + 60_000)
  assert.equal(templates(w).length, 1)
  const code = codeSentTo(w, A)
  assert.ok(!JSON.stringify(asked.body).includes(code))

  await refusal(verify(w, 'one', challengeId, wrong(code)), 422, 'wrong_code')
  await refusal(verify(w, 'two', challengeId, code), 403, 'other_browser')
  await refusal(verify(w, 'one', 'f'.repeat(32), code), 410, 'expired')
  const burst = await Promise.all([1, 2, 3, 4].map(() => verify(w, 'one', challengeId, code)))
  assert.deepEqual(burst.map((r) => r.status).sort(), [200, 410, 410, 410])
  const done = burst.find((r) => r.status === 200)!.body
  assert.ok(phoneCodeProof(done), JSON.stringify(done))
  assert.equal(done.phone, A)
  assert.equal(done.existing, false)
  assert.equal(done.account, undefined)
  assert.equal(done.proof.state, state('one'))
  assert.ok(!done.proof.id.includes(code))
  assert.ok(done.proof.expiresAt <= Date.now() + 10 * 60_000)
  // Phone proof alone does not establish a merchant identity.
  assert.doesNotMatch(await say(w, A, 'السلام عليكم'), /شركاء تولاها/)
})

test('TA-23 asking again answers the same challenge until a new code is due', async (t) => {
  const w = await open(t)
  const first = (await send(w, A, 'one')).body
  const old = codeSentTo(w, A)
  const again = await send(w, A, 'one')
  assert.deepEqual(again.body, first)
  await refusal(send(w, A, 'one', { challengeId: first.challengeId }), 429, 'resend_wait')
  assert.equal(templates(w).length, 1)

  await age(w, 'one')
  const second = await send(w, A, 'one', { challengeId: first.challengeId })
  assert.equal(second.status, 200)
  assert.equal(second.body.challengeId, first.challengeId)
  assert.equal(templates(w).length, 2)
  const fresh = codeSentTo(w, A)
  if (old !== fresh) await refusal(verify(w, 'one', first.challengeId, old), 422, 'wrong_code')
  assert.equal((await verify(w, 'one', first.challengeId, fresh)).status, 200)
})

test('TA-23 the portal is refused without consent or a well-formed request, sending nothing', async (t) => {
  const w = await open(t)
  await refusal(send(w, A, 'one', { consent: false }), 422, 'consent_required')
  await refusal(send(w, A, 'one', { consent: undefined }), 422, 'consent_required')
  await refusal(send(w, A, 'one', { phone: 'x' }), 422, 'invalid')
  await refusal(send(w, A, 'one', { extra: 1 }), 422, 'invalid')
  await refusal(send(w, A, 'one', { state: 'short' }), 422, 'invalid')
  assert.equal(templates(w).length, 0)
})

test('TA-23 five wrong portal entries end the code', async (t) => {
  const w = await open(t)
  const { challengeId } = (await send(w, A, 'one')).body
  const code = codeSentTo(w, A)
  for (let i = 0; i < 5; i++)
    await refusal(verify(w, 'one', challengeId, wrong(code)), 422, 'wrong_code')
  await refusal(verify(w, 'one', challengeId, code), 429, 'too_many_attempts')
})

test('TA-23 a registration with a code records a new number and changes no other', async (t) => {
  const w = await open(t)
  // A form to correct costs no code.
  const { challengeId } = (await send(w, A, 'one')).body
  const code = codeSentTo(w, A)
  for (const bad of [
    { ...business, type: 'team' },
    { ...business, city: 'مدينة من أربع كلمات' },
    { ...business, name: '12345' },
  ])
    await refusal(verify(w, 'one', challengeId, code, bad), 422, 'invalid')
  const made = await verify(w, 'one', challengeId, code, business)
  assert.equal(made.status, 200)
  assert.ok(phoneCodeProof(made.body), JSON.stringify(made.body))
  assert.equal(made.body.existing, false)
  assert.deepEqual(made.body.account, { ...business, receiving: false, consentedAt: null })

  await age(w, 'one')
  const again = await prove(w, A, 'other', { ...business, name: 'اسم ثان', type: 'individual' })
  assert.equal(again.body.existing, true)
  assert.deepEqual(again.body.account, made.body.account)
  // The website sees the same account: it signs in, and cannot be registered over.
  await skipCooldown(w)
  assert.match((await signIn(w, A, login(A))).toString(), /\/partner\//)
})

test('TA-23 an account asked about by the older link keeps the portal shape', async (t) => {
  const w = await open(t)
  await prove(w, A, 'one', business)
  const started = await start(w, A, 'two')
  const ready = new URL(started.body.link).searchParams.get('text')!
  assert.match(ready, /^دخول شريك [a-f0-9]{32}$/)
  const before = w.texts(A).length
  await w.say(A, ready)
  await until(async () => w.texts(A).length > before, 'the return link')
  const link = w
    .texts(A)
    .at(-1)!
    .match(/proof=([a-f0-9]{64})/)![1]
  const claimed = await claim(w, 'two', link)
  assert.ok(phoneHandoff(claimed.body), JSON.stringify(claimed.body))
})

test('TA-23 an email is never a way into, or a merge of, another account', async (t) => {
  const w = await open(t)
  await signIn(w, A, join(A, 'Owner@example.org'))
  const account = await w.raw(w.room(A), 'partner-account')
  assert.equal(account.email, 'owner@example.org')
  for (const fields of [login(A), login(A, 'else@example.org'), join(A, 'else@example.org')]) {
    await skipCooldown(w)
    const started = await begin(w, fields)
    const r = await enter(w, started.cookie, codeSentTo(w, A))
    assert.equal(r.status, 403, JSON.stringify(fields))
  }
  assert.deepEqual(await w.raw(w.room(A), 'partner-account'), account)
  await skipCooldown(w)
  assert.ok(await signIn(w, A, login(A, 'owner@example.org')))

  // The same address on another number is that number's own account, and reaches nothing of A's.
  await signIn(w, B, { ...join(B, 'owner@example.org'), name: 'ورشة أخرى' })
  assert.equal((await w.raw(w.room(B), 'partner-account')).name, 'ورشة أخرى')
  assert.deepEqual(await w.raw(w.room(A), 'partner-account'), account)
})

test('TA-23 an account saved without an email signs in without one', async (t) => {
  const w = await open(t)
  await signIn(w, A, join(A))
  await skipCooldown(w)
  const typed = await begin(w, login(A, 'someone@example.org'))
  assert.equal((await enter(w, typed.cookie, codeSentTo(w, A))).status, 403)
  await skipCooldown(w)
  assert.ok(await signIn(w, A, login(A)))
  // And a number with no account has nothing to sign in to.
  const none = await begin(w, login(B))
  assert.equal((await enter(w, none.cookie, codeSentTo(w, B))).status, 403)
})

test('TA-23 the code is kept nowhere in the clear and never reaches the model', async (t) => {
  const w = await open(t)
  let asked = ''
  w.answer((body) => {
    asked += JSON.stringify(body)
    return { status: 'completed', output: [] }
  })
  await begin(w, join(A))
  const code = codeSentTo(w, A)
  const stored = JSON.stringify([await access(w), await w.raw(w.room(A))])
  assert.doesNotMatch(stored, new RegExp('[":]' + code + '[",}]'))
  // Typed into the chat by mistake, it is answered with a fixed line.
  const reply = await say(w, A, code)
  assert.match(reply, /لا ترسل الرمز/)
  assert.doesNotMatch(reply, new RegExp(code))
  assert.doesNotMatch(asked, new RegExp(code))
  assert.doesNotMatch(JSON.stringify(await w.read(A)), new RegExp('"content":"' + code))
  await sleep(100)
  assert.doesNotMatch(w.logs.join(''), new RegExp(code))
})

test('TA-23 a browser that asks again enters the newest code', async (t) => {
  const w = await open(t)
  const first = await begin(w, join(A))
  const old = codeSentTo(w, A)
  await skipCooldown(w)
  // The website's form is cross-site, so the browser sends no earlier cookie and is given a new one.
  const second = await begin(w, join(A))
  assert.notEqual(second.cookie, first.cookie)
  const fresh = codeSentTo(w, A)
  if (old !== fresh) assert.equal((await enter(w, second.cookie, old)).status, 400)
  assert.equal((await enter(w, second.cookie, fresh)).status, 303)
})

test('TA-23 only a waiting code is held back from the assistant', async (t) => {
  const w = await open(t)
  const held = /لا ترسل الرمز/
  assert.doesNotMatch(await say(w, A, '150000'), held)
  const { challengeId } = (await send(w, A, 'one')).body
  assert.match(await say(w, A, '١٥٠٠٠٠'), held)
  assert.equal((await verify(w, 'one', challengeId, codeSentTo(w, A))).status, 200)
  assert.doesNotMatch(await say(w, A, '150000'), held)
})

test('TA-23 the welcome waits for a partner who has never written, then lapses', async (t) => {
  const w = await open(t)
  assert.equal((await prove(w, A, 'one', business)).status, 200)
  assert.equal((await prove(w, B, 'two', business)).status, 200)
  // Waking a room that holds nothing else keeps the mark.
  await w.wake(A)
  await sleep(300)
  assert.match(await say(w, A, 'السلام عليكم'), /شركاء تولاها/)
  await w.writeRaw(w.room(B), 'partner-flags', { welcomeUntil: Date.now() - 1 })
  await w.wake(B)
  await until(async () => (await w.raw(w.room(B), 'partner-flags')) === null, 'the mark to lapse')
  assert.doesNotMatch(await say(w, B, 'السلام عليكم'), /شركاء تولاها/)
})

test('TA-23 deleting the account takes its welcome with it', async (t) => {
  const w = await open(t)
  const link = await signIn(w, A, join(A))
  const r = await post(w, { action: 'delete', confirm: 'yes' }, { origin: WORKER }, link)
  assert.equal(r.status, 200)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
  assert.doesNotMatch(await say(w, A, 'السلام عليكم'), /شركاء تولاها/)
})

test('TA-23 saving the account again from the page keeps what the code registration recorded', async (t) => {
  const w = await open(t)
  assert.equal((await prove(w, A, 'one', business)).status, 200)
  await say(w, A, 'السلام عليكم')
  await skipCooldown(w)
  const link = await signIn(w, A, login(A))
  const r = await post(w, { ...profile, action: 'activate', agree: 'yes' }, { origin: WORKER }, link)
  assert.equal(r.status, 201, await r.clone().text())
  assert.equal((await w.raw(w.room(A), 'partner-account')).type, 'company')
})

test('TA-24 the website sends no code without the box ticked, to join or to sign in', async (t) => {
  const w = await open(t)
  for (const fields of [join(A), login(A)]) {
    const { code_consent: _, ...silent } = fields
    for (const unticked of [silent, ...['', 'on', 'no'].map((v) => ({ ...silent, code_consent: v }))]) {
      const page = await begin(w, unticked)
      assert.equal(page.status, 200, JSON.stringify(unticked))
      assert.match(page.html, /وافق على إرسال الرمز/)
      assert.equal(page.cookie, '')
    }
  }
  assert.equal(templates(w).length, 0)
  // Refused before anything is counted: the number can ask at once.
  assert.equal((await begin(w, login(A))).status, 200)
  assert.equal(templates(w, A).length, 1)
})

test('TA-24 closed, the earlier sign-in asks for no code permission', async (t) => {
  const w = await world(t)
  const page = await begin(w, { mode: 'login', phone: A, email: '' })
  assert.equal(page.status, 200)
  assert.match(page.html, /https:\/\/wa\.me\/966530999475\?text=/)
  assert.equal(templates(w).length, 0)
})

test('TA-24 nothing is sent unless the trusted sender is the number Graph is asked for', async (t) => {
  const { PARTNER_OTP_SENDER_ID: _, ...unnamed } = ON
  const settings = [
    unnamed,
    { ...ON, PARTNER_OTP_SENDER_ID: '' },
    { ...ON, PARTNER_OTP_SENDER_ID: '23' },
    { ...ON, PARTNER_OTP_SENDER_ID: '22 ' },
    { ...ON, PARTNER_OTP_SENDER_ID: '966530999475' },
  ]
  for (const over of settings) {
    const w = await world(t, over)
    const page = await begin(w, login(A))
    assert.equal(page.status, 503, JSON.stringify(over))
    assert.equal(page.cookie, '')
    await refusal(send(w, A, 'one'), 403, 'disabled')
    assert.equal(templates(w).length, 0, JSON.stringify(over))
    // No code is kept and nothing is counted against the number.
    assert.equal(await access(w), null)
    await sleep(100)
    assert.match(w.logs.join(''), /wa_code_sender_untrusted/)
  }
})

// ---- TA-25: another code from the same page ----

const resend = (w: World, cookie: string, origin = WORKER) =>
  post(w, { mode: 'resend' }, { origin, ...(cookie ? { cookie } : {}) })
/** Lets the web browser's minute before a new code pass. */
async function due(w: World) {
  const held = await access(w)
  for (const code of Object.values<any>(held.codes)) code.resendAt = Date.now() - 1
  await w.writeRaw(book(w), 'access', held)
  await skipCooldown(w)
}

test('TA-25 the code page sends a new code to the same number, for the same browser', async (t) => {
  const w = await open(t)
  const started = await begin(w, login(A))
  assert.match(started.html, /name="mode" value="resend"/)
  const first = codeSentTo(w, A)
  await w.writeRaw(w.room(A), 'partner-account', { ...profile, expires: Date.now() + 3_600_000 })
  await due(w)
  const again = await resend(w, started.cookie)
  const html = await again.text()
  assert.equal(again.status, 200, html)
  assert.match(html, /أدخل أحدث رمز واتساب/)
  assert.match(html, /name="code"/)
  assert.doesNotMatch(html, new RegExp(A))
  assert.equal(templates(w, A).length, 2)
  assert.equal(templates(w).length, 2)
  assert.equal(again.headers.get('set-cookie')!.split(';')[0], started.cookie)
  const second = codeSentTo(w, A)
  if (first !== second) assert.equal((await enter(w, started.cookie, first)).status, 400)
  assert.equal((await enter(w, started.cookie, second)).status, 303)
})

test('TA-25 asked again too soon, nothing is sent and the code held still works', async (t) => {
  const w = await open(t)
  const started = await begin(w, join(A))
  const early = await resend(w, started.cookie)
  const html = await early.text()
  assert.equal(early.status, 429)
  assert.match(html, /دقيقة/)
  assert.doesNotMatch(html, /أرسلنا رمزًا جديدًا/)
  assert.match(html, /name="code"/)
  assert.equal(templates(w).length, 1)
  assert.equal((await enter(w, started.cookie, codeSentTo(w, A))).status, 303)
})

test('TA-25 only the browser and the page that asked can have a new code sent', async (t) => {
  const w = await open(t)
  const started = await begin(w, login(A))
  await due(w)
  assert.equal((await resend(w, started.cookie, SITE)).status, 403)
  assert.equal((await resend(w, started.cookie, 'https://evil.example')).status, 403)
  for (const cookie of ['', '__Host-tw_flow=' + 'b'.repeat(64)]) {
    const r = await resend(w, cookie)
    assert.equal(r.status, 400)
    assert.match(await r.text(), /انتهى الرمز/)
  }
  assert.equal(templates(w).length, 1)
})

test('TA-25 after five wrong entries a new code is offered and works', async (t) => {
  const w = await open(t)
  await w.writeRaw(w.room(A), 'partner-account', { ...profile, expires: Date.now() + 3_600_000 })
  const started = await begin(w, login(A))
  const code = codeSentTo(w, A)
  for (let i = 0; i < 5; i++) await enter(w, started.cookie, wrong(code))
  const dead = await enter(w, started.cookie, code)
  const html = await dead.text()
  assert.equal(dead.status, 400)
  assert.match(html, /name="mode" value="resend"/)
  await due(w)
  assert.equal((await resend(w, started.cookie)).status, 200)
  assert.equal((await enter(w, started.cookie, codeSentTo(w, A))).status, 303)
})

test('TA-25 resending counts against the number and stops at its hourly limit', async (t) => {
  const w = await open(t)
  const started = await begin(w, login(A))
  for (let i = 0; i < 4; i++) {
    await due(w)
    assert.equal((await resend(w, started.cookie)).status, 200)
  }
  await due(w)
  const full = await resend(w, started.cookie)
  assert.equal(full.status, 429)
  assert.match(await full.text(), /بلغت حد الإرسال/)
  assert.equal(templates(w, A).length, 5)
})

test('TA-25 a new code Meta refuses or does not confirm is not called sent', async (t) => {
  const w = await open(t)
  const started = await begin(w, login(A))
  await due(w)
  w.refuse(A, 500)
  const unsure = await resend(w, started.cookie)
  const html = await unsure.text()
  assert.equal(unsure.status, 200)
  assert.match(html, /ما تأكدنا/)
  assert.doesNotMatch(html, /أرسلنا رمزًا جديدًا/)
  await due(w)
  w.refuse(A, 400)
  const refused = await resend(w, started.cookie)
  assert.equal(refused.status, 503)
  assert.doesNotMatch(await refused.text(), /أرسلنا/)
})

test('TA-25 closed, there is no resend step and the ready message says no code went', async (t) => {
  const w = await world(t)
  assert.equal((await resend(w, '__Host-tw_flow=' + 'a'.repeat(64))).status, 403)
  for (const fields of [join(A), login(A)]) {
    const asked = await begin(w, fields)
    assert.match(asked.html, /https:\/\/wa\.me\/966530999475\?text=/)
    assert.match(asked.html, /ما أرسلنا لك رمزًا/)
    assert.doesNotMatch(asked.html, /أرسلنا رمزًا من/)
  }
  // A form that never asked for a code is answered exactly as before.
  const { code_consent: _, ...earlier } = login(A)
  assert.doesNotMatch((await begin(w, earlier)).html, /رمزًا/)
  assert.equal(templates(w).length, 0)
})

/** Each form on a page, as a browser would post it with nothing ticked. */
const forms = (html: string) =>
  [...html.matchAll(/<form[^>]*>(.*?)<\/form>/gs)].map(([, inner]) =>
    Object.fromEntries(
      [...inner.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)">/g)].map((m) => [
        m[1],
        m[2],
      ]),
    ),
  )
/** The portal of 95e5717 composed without codes, and the form published today: no box in either. */
const boxless = (fields: ReturnType<typeof join>) => {
  const { code_consent: _, ...silent } = fields
  return silent
}
const confirm = (w: World, fields: Record<string, string>, origin = WORKER) =>
  begin(w, fields, { origin })

test('TA-26 without the box, the page asks for it and nothing is sent, counted or kept', async (t) => {
  const w = await open(t)
  const page = await begin(w, boxless(join('+' + A, 'Shop@Demo.example')))
  assert.equal(page.status, 200)
  assert.match(page.html, /ما أرسلنا شيئًا/)
  assert.match(page.html, /<input type="checkbox" name="code_consent" value="yes" required>/)
  assert.doesNotMatch(page.html, /checked/)
  assert.equal(page.cookie, '')
  assert.equal(page.headers.get('referrer-policy'), 'same-origin')
  assert.equal(templates(w).length, 0)
  assert.ok(!(await access(w)))
  const [code, message] = forms(page.html)
  const carried = { mode: 'join', phone: A, email: 'shop@demo.example', ...profile, save: 'yes' }
  assert.deepEqual(code, { step: 'code', ...carried })
  assert.deepEqual(message, { step: 'message', ...carried })
})

test('TA-26 ticking the box there finishes the sign-up with one code', async (t) => {
  const w = await open(t)
  const [code] = forms((await begin(w, boxless(join(A)))).html)
  const sent = await confirm(w, { ...code, ...AGREED })
  assert.match(sent.html, /أدخل رمز واتساب/)
  assert.equal(templates(w, A).length, 1)
  assert.equal((await enter(w, sent.cookie, codeSentTo(w, A))).status, 303)
  assert.equal((await w.raw(w.room(A), 'partner-account')).name, profile.name)
})

test('TA-26 the second page without the tick sends and counts nothing either', async (t) => {
  const w = await open(t)
  const [code] = forms((await begin(w, boxless(join(A)))).html)
  const again = await confirm(w, code)
  assert.match(again.html, /وافق على إرسال الرمز/)
  assert.equal(templates(w).length, 0)
  assert.ok(!(await access(w)))
})

test('TA-26 the ready message instead takes no code and still opens the account', async (t) => {
  const w = await open(t)
  const [, message] = forms((await begin(w, boxless(join(A)))).html)
  const ready = await confirm(w, message)
  assert.equal(ready.status, 200)
  const href = ready.html.match(/href="(https:\/\/wa\.me\/966530999475\?text=[^"]+)"/)![1]
  assert.equal(templates(w).length, 0)
  const reply = await say(w, A, new URL(href).searchParams.get('text')!)
  assert.match(reply, /\/partner\//)
})

test('TA-26 only our own page takes the second step', async (t) => {
  const w = await open(t)
  const [code, message] = forms((await begin(w, boxless(join(A)))).html)
  for (const origin of [SITE, 'https://evil.example', 'null'])
    for (const fields of [{ ...code, ...AGREED }, message])
      assert.equal((await confirm(w, fields, origin)).status, 403, origin)
  assert.equal(templates(w).length, 0)
  assert.ok(!(await access(w)))
})

test('TA-26 codes closed between the two pages, the ready message says none went', async (t) => {
  const w = await world(t)
  const step = { ...join(A), step: 'code' }
  const page = await confirm(w, step)
  assert.equal(page.status, 200, page.html)
  assert.match(page.html, /https:\/\/wa\.me\/966530999475\?text=/)
  assert.match(page.html, /ما أرسلنا لك رمزًا/)
  assert.equal(templates(w).length, 0)
})

test('TA-26 wrong details are still sent back to be corrected, box or no box', async (t) => {
  const w = await open(t)
  const page = await begin(w, boxless(join('12')))
  assert.equal(page.status, 400)
  assert.match(page.html, /راجع البيانات/)
  assert.ok(!(await access(w)))
})

// ---- TA-27: the way back to the portal from the worker's own account pages ----

const RETURN = { PARTNER_PORTAL_RETURN: 'on' }
const PORTAL_LOGIN = SITE + '/partners/portal/#/login'
const anchors = (html: string) => [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>/g)]
const toPortal = (html: string) => anchors(html).filter((a) => a[1].includes('/partners/portal'))
/** One link, to the one fixed address, with words saying it signs nobody in. */
function returns(html: string) {
  const links = toPortal(html)
  assert.deepEqual(
    links.map((a) => a[1]),
    [PORTAL_LOGIN],
    html,
  )
  assert.match(links[0][0], /rel="noreferrer"/)
  assert.match(html, /العودة لا تسجّل دخولك/)
}
const read = async (w: World, url: string) => (await w.mf.dispatchFetch(url)).text()
/** The private page's own forms: activate, pause, delete. */
async function act(w: World, url: string, fields: Record<string, string>) {
  const r = await post(w, fields, { origin: WORKER }, url)
  return { status: r.status, html: await r.text() }
}
const activate = { ...profile, agree: 'yes', action: 'activate' }

test('TA-27 the return is closed unless its switch says on, exactly', async (t) => {
  for (const value of [undefined, 'off', 'true', 'ON']) {
    const w = await open(t, value ? { PARTNER_PORTAL_RETURN: value } : {})
    const page = await signIn(w, A, join(A))
    assert.equal(toPortal(await read(w, page)).length, 0, String(value))
    const again = await begin(w, join(B))
    assert.equal(toPortal(again.html).length, 0)
  }
})

test('TA-27 after a code, the account page offers the one fixed way back', async (t) => {
  const w = await open(t, RETURN)
  // Nothing a request carries can name the address.
  const evil = { return: 'https://evil.example', next: '//evil.example', redirect: 'evil.example' }
  const started = await begin(w, { ...join(A), ...evil })
  const landed = await post(
    w,
    { mode: 'code', code: codeSentTo(w, A), ...evil },
    { origin: WORKER, cookie: started.cookie },
    ENDPOINT + '?return=https://evil.example',
  )
  assert.equal(landed.status, 303)
  const location = landed.headers.get('location')!
  assert.match(location, /^https:\/\/pilot\.example\/partner\/[a-f0-9]{64}\/[a-f0-9]{32}$/)
  const html = await read(w, location + '?return=https://evil.example')
  assert.match(html, /<h1>حساب الشريك<\/h1>/)
  returns(html)
  assert.doesNotMatch(html, /evil\.example|ما حُفظ تسجيلك بعد/)
})

test('TA-27 activating, pausing and deleting keep the way back', async (t) => {
  const w = await open(t, RETURN)
  const first = await signIn(w, A, join(A))
  const quiet = await act(w, first, activate)
  assert.equal(quiet.status, 409)
  assert.match(quiet.html, /أرسل لتولاها أولًا/)
  returns(quiet.html)
  await say(w, A, 'مرحبا')
  const done = await act(w, first, activate)
  assert.equal(done.status, 201, done.html)
  returns(done.html)

  await skipCooldown(w)
  const paused = await act(w, await signIn(w, A, login(A)), { action: 'pause' })
  assert.equal(paused.status, 200)
  returns(paused.html)

  await skipCooldown(w)
  const gone = await act(w, await signIn(w, A, login(A)), { action: 'delete', confirm: 'yes' })
  assert.equal(gone.status, 200)
  returns(gone.html)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
})

test('TA-27 a code that proves the number but opens nothing also shows the way back', async (t) => {
  const w = await open(t, RETURN)
  await signIn(w, A, join(A))
  await skipCooldown(w)
  const second = await begin(w, join(A))
  assert.equal(toPortal(second.html).length, 0, 'not before the code')
  const miss = await enter(w, second.cookie, wrong(codeSentTo(w, A)))
  assert.equal(toPortal(await miss.text()).length, 0, 'not after a wrong code')
  const taken = await enter(w, second.cookie, codeSentTo(w, A))
  assert.equal(taken.status, 403)
  const html = await taken.text()
  assert.match(html, /هذا الرقم مرتبط بحساب/)
  returns(html)
})

test('TA-27 codes closed: the private link opens an unsaved page that says so', async (t) => {
  const w = await world(t, RETURN)
  const ready = await (await post(w, join(A))).text()
  assert.equal(toPortal(ready).length, 0, 'not before WhatsApp proves the number')
  const message = new URL(anchors(ready).find((a) => a[1].includes('wa.me'))![1]).searchParams
  const link = (await say(w, A, message.get('text')!)).match(/https:\/\/\S+\/partner\/\S+/)![0]
  const unsaved = await read(w, link)
  returns(unsaved)
  assert.match(unsaved, /ما حُفظ تسجيلك بعد/)
  assert.equal(await w.raw(w.room(A), 'partner-account'), null)
  // Confirmed here, it is saved, and the page after says nothing about unsaved work.
  const done = await act(w, link, activate)
  assert.equal(done.status, 201, done.html)
  returns(done.html)
  assert.doesNotMatch(done.html, /ما حُفظ تسجيلك بعد/)
})

test('TA-27 a full directory after sign-in still shows the way back', async (t) => {
  const w = await open(t, RETURN)
  const page = await signIn(w, A, join(A))
  await say(w, A, 'مرحبا')
  const other = { name: 'نشاط', city: 'جدة', service: 'سباكة', key: 'k', allowContact: false }
  const expires = Date.now() + 3_600_000
  const rows = Array.from({ length: 200 }, (_, i) => ({ ...other, id: 'other-' + i, expires }))
  await w.writeRaw(w.named('network/v1/11/22'), 'partners', rows)
  const full = await act(w, page, activate)
  assert.equal(full.status, 409, full.html)
  returns(full.html)
})

test('TA-27 the account page lets its own buttons name their origin', async (t) => {
  const w = await open(t)
  const page = await signIn(w, A, join(A))
  // Under no-referrer a browser posts `Origin: null`, which the worker refuses.
  const shown = await w.mf.dispatchFetch(page)
  assert.equal(shown.headers.get('referrer-policy'), 'same-origin')
  const nameless = await post(w, activate, { origin: 'null' }, page)
  assert.equal(nameless.status, 400)
})

test('signed portal: rejects altered or replayed requests and verifies a phone without email', async t => {
  const secret = 'b'.repeat(64)
  const w = await open(t, { TASKS_ORIGIN: phoneOrigin, PARTNER_PHONE_SECRET: secret })
  const action = 'code/send'
  const body = JSON.stringify({ state: state('remote'), phone: A, source: 'test', consent: true })
  async function signed(path: string, data: string, at = String(Date.now())) {
    const nonce = crypto.randomUUID().replaceAll('-', '')
    const mac = await signature(secret, payload(path, at, nonce, data))
    return (route = path, raw = data, auth = mac) =>
      w.mf.dispatchFetch(phoneOrigin + phonePrefix + route, {
        method: 'POST',
        headers: {
          'x-tw-time': at, 'x-tw-nonce': nonce, 'x-tw-auth': auth, 'content-type': 'application/json',
        },
        body: raw,
      })
  }
  assert.equal((await (await signed('ready', '{}'))()).status, 200)
  const request = await signed(action, body)
  assert.equal((await request(action, body, '')).status, 404)
  assert.equal((await request('start')).status, 404)
  assert.equal((await request(action, body + ' ')).status, 404)
  assert.equal((await (await signed(action, body, String(Date.now() - 61000)))()).status, 404)
  assert.equal(templates(w).length, 0)
  const sent = await request()
  assert.equal(sent.status, 200)
  assert.equal((await request()).status, 404)
  assert.equal(templates(w, A).length, 1)
  const { challengeId } = (await sent.json()) as { challengeId: string }
  const proof = await signed('code/verify', JSON.stringify({
    state: state('remote'), challengeId, code: codeSentTo(w, A), register: business,
  }))
  const verified = await proof()
  assert.equal(verified.status, 200)
  assert.equal(((await verified.json()) as { phone: string }).phone, A)
  assert.equal((await proof()).status, 404)
})


test('OTP in a sentence or media caption is removed before storage even if confirmed while queued', async (t) => {
  const w = await open(t)
  let modelCalls = 0
  w.answer(() => {
    modelCalls++
    return { status: 'completed', output: [] }
  })
  const { challengeId } = (await send(w, A, 'privacy')).body
  const code = codeSentTo(w, A)
  const arabic = code.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])
  const eastern = code.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
  const items = [
    { type: 'text', text: 'رمزي هو ' + code + '، وش أسوي؟' },
    { type: 'text', text: 'رمز التحقق ' + arabic },
    { type: 'image', text: 'الرمز ' + eastern.slice(0, 3) + ' ' + eastern.slice(3), mediaId: '87129' },
  ]
  // Hold the queue until after the browser spends the code. Never call Graph or the
  // model for these fixtures: the harness intercepts both even on a regression.
  const now = Date.now()
  await w.put(A, {
    pending: [], history: [], seen: [], expires: now + 3_600_000,
    outgoing: { phase: 'ready', next: now + 600_000, text: 'hold', to: A },
  })
  for (const [i, item] of items.entries()) {
    const r = await w.room(A).fetch('https://chat.internal/inbox', {
      method: 'POST',
      body: JSON.stringify({ ...item, from: A, id: 'otp.' + i, timestamp: Math.floor(now / 1000) }),
    })
    assert.equal(r.status, 202)
  }
  const queued = (await w.read(A)).pending
  assert.equal(queued.length, items.length)
  for (const pending of queued) {
    assert.equal(pending.text, '')
    assert.equal(pending.type, 'otp-warning')
    assert.ok(!('mediaId' in pending))
    assert.equal(pending.codeWarningLanguage, 'ar')
  }
  assert.equal((await verify(w, 'privacy', challengeId, code)).status, 200)
  await w.edit(A, (thread) => { delete thread.outgoing })
  await w.wake(A)
  await w.settle(A)
  assert.equal(modelCalls, 0)
  assert.deepEqual((await w.read(A)).history, [])
  assert.equal(w.texts(A).length, items.length)
  for (const reply of w.texts(A)) assert.match(reply, /لا ترسل الرمز/)
  for (const item of items) assert.ok(!w.logs.join('').includes(item.text))
})

test('ready refuses missing sending credentials and a closed audience without sending', async (t) => {
  const secret = 'e'.repeat(64)
  const variants: Record<string, string>[] = [
    { OPENAI_API_KEY: ' ' },
    { META_APP_SECRET: '' },
    { WA_VERIFY_TOKEN: '' },
    { WA_ACCESS_TOKEN: '' },
    { GRAPH_VERSION: '' },
    { WABA_ID: '' },
    { PILOT_SENDERS: '' },
    { AUDIENCE: 'public', PUBLIC_FROM: '2999-12-31T23:59:59Z' },
  ]
  for (const missing of variants) {
    await t.test(Object.keys(missing).join(', '), async (probe) => {
      const w = await open(probe, { TASKS_ORIGIN: phoneOrigin, PARTNER_PHONE_SECRET: secret, ...missing })
      const at = String(Date.now())
      const nonce = crypto.randomUUID().replaceAll('-', '')
      const mac = await signature(secret, payload('ready', at, nonce, '{}'))
      const r = await w.mf.dispatchFetch(phoneOrigin + phonePrefix + 'ready', {
        method: 'POST',
        headers: {
          'x-tw-time': at, 'x-tw-nonce': nonce, 'x-tw-auth': mac, 'content-type': 'application/json',
        },
        body: '{}',
      })
      assert.equal(r.status, 404, Object.keys(missing).join(','))
      assert.equal(await r.text(), '')
      assert.equal(w.sent.length, 0)
    })
  }
})

test('admin keeps one verified delivery after code use, without the code or raw identifier', async t => {
  const key = 'a'.repeat(64)
  const w = await open(t, { AUDIENCE: 'public', PUBLIC_FROM: '2025-01-01', PARTNER_PHONE_SECRET:key, TASKS_ORIGIN:phoneOrigin })
  const { challengeId } = (await send(w, A, 'privacy')).body
  const code = codeSentTo(w, A)
  assert.equal((await verify(w, 'privacy', challengeId, code)).status, 200)
  for (const status of ['delivered','delivered','sent']) {
    const body = JSON.stringify({object:'whatsapp_business_account',entry:[{id:'11',changes:[{field:'messages',value:{
      metadata:{phone_number_id:'22'}, statuses:[{id:'wamid.1',recipient_id:A,status}],
    }}]}]})
    const res = await w.mf.dispatchFetch(WORKER+'/webhook',{method:'POST',body,headers:{
      'content-type':'application/json', 'x-hub-signature-256':'sha256='+createHmac('sha256','fixture-sign').update(body).digest('hex'),
    }})
    assert.equal(res.status,200)
  }
  await sleep(150)
  const at=String(Date.now()), nonce=crypto.randomUUID()
  const response = await w.mf.dispatchFetch(phoneOrigin+'/bridge/admin/activity',{method:'POST',headers:{
    'x-tw-time':at, 'x-tw-nonce':nonce,'x-tw-auth':await signature(key,['tawallaha-admin-activity-v1',at,nonce].join('\n')),
  }})
  assert.equal(response.status,200)
  const { codes } = await response.json() as any
  assert.equal(codes.length,1)
  assert.equal(codes[0].suffix,A.slice(-4))
  assert.equal(codes[0].status,'delivered')
  assert.ok(codes[0].deliveredAt && codes[0].verifiedAt)
  assert.ok(!JSON.stringify(codes).includes(A))
  assert.equal(codes[0].message, undefined)
  assert.equal(codes[0].code, undefined)
  const query = (number: string) => w.mf.dispatchFetch(phoneOrigin+'/bridge/admin/activity',{
    method:'POST',body:number,headers:{'x-tw-proof':'last','x-tw-time':at,'x-tw-nonce':nonce,'x-tw-auth':signed},
  })
  const signed = await signature(key,['tawallaha-admin-proof-v1/'+A,at,nonce].join('\n'))
  assert.equal((await query(B)).status,404)
  const ok = await query(A)
  assert.equal(ok.status,200)
  const result = await ok.json() as any
  assert.deepEqual(Object.keys(result),['lastVerifiedAt'])
  assert.ok(Math.abs(result.lastVerifiedAt - codes[0].verifiedAt) < 5000)
})

test('a partner asking as a customer gets no merchant prefix, then no delayed welcome', async (t) => {
  const w = await open(t)
  await signIn(w, A, join(A))
  assert.doesNotMatch(await say(w, A, 'أحتاج مصور في جدة'), /شركاء تولاها/)
  assert.doesNotMatch(await say(w, A, 'السلام عليكم'), /شركاء تولاها/)
})
