// TA-24: the partner portal of 13cf5ae (feature/partner-portal) signing in by code against the real
// worker, both inside workerd. The portal is read from git into a temporary directory and nothing of
// it is copied into the tree. Meta is simulated, numbers are invented, nothing leaves the machine.
// Without that commit in the clone the suite is skipped, not passed.
import { after, describe, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { A, B, bundle, world, type World } from './wa-partner-harness'

const PORTAL = '13cf5ae'
const ORIGIN = 'https://portal.test'
const ON = {
  PARTNER_OTP: 'on',
  PARTNER_OTP_TEMPLATE: 'tawallaha_login_code',
  PARTNER_OTP_SENDER_ID: '22',
}

function portalSources(): { dir?: string; skip?: string } {
  const dir = mkdtempSync(join(tmpdir(), 'portal-' + PORTAL + '-'))
  try {
    const tar = execFileSync(
      'git',
      ['archive', PORTAL, 'server', 'shared', 'src/portals/partner/domain'],
      {
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
    return { dir }
  } catch {
    rmSync(dir, { recursive: true, force: true })
    return { skip: `needs ${PORTAL}: run "git fetch origin feature/partner-portal"` }
  }
}
const sources = portalSources()
if (sources.dir) after(() => rmSync(sources.dir!, { recursive: true, force: true }))

/** The portal as its host would compose it with codes turned on. */
const HOST = `
import { bindingSource } from './server/partner/binding'
import { partnerPortalObject } from './server/partner/durable-object'
import { bindingPhone } from './server/partner/phone'
import { bindingRegistry } from './server/partner/registry'
import { resendMailer } from './server/partner/resend'
export class LivePortal extends partnerPortalObject((env) => ({
  origins: ['${ORIGIN}'],
  secret: 'test-only-secret',
  requests: bindingSource(env.WHATSAPP),
  registry: bindingRegistry(env.WHATSAPP),
  phone: { proofs: bindingPhone(env.WHATSAPP, { codes: true }), home: '/partners/portal/' },
  mailer: resendMailer('test-only-key', 'Tawallaha <codes@demo.example>'),
})) {}
export default { fetch: (request, env) => env.PORTAL.get(env.PORTAL.idFromName('portal')).fetch(request) }`

let built: Promise<string> | undefined
const portalScript = () =>
  (built ??= bundle({
    stdin: { contents: HOST, resolveDir: sources.dir!, loader: 'ts' },
    nodePaths: [resolve('node_modules')],
  }))

async function both(t: TestContext, over: Record<string, string> = ON) {
  const w = await world(t, over, undefined, {
    workers: [
      {
        name: 'live',
        script: await portalScript(),
        modules: true,
        compatibilityDate: '2025-12-01',
        durableObjects: { PORTAL: { className: 'LivePortal', useSQLite: true } },
        serviceBindings: { WHATSAPP: { name: 'wa', entrypoint: 'partnerRequests' } },
        // No mail is part of this; anything outbound from the portal fails the call.
        outboundService: () => {
          throw new Error('The portal reached outside')
        },
      },
    ],
  })
  const portal = (await w.mf.getWorker('live')) as unknown as {
    fetch(url: string, init?: RequestInit): Promise<Response>
  }
  /** One browser on the portal. */
  function browser() {
    const jar = new Map<string, string>()
    const call = async (path: string, body?: unknown) => {
      const headers: Record<string, string> = {}
      if (jar.size) headers.Cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ')
      if (body !== undefined)
        Object.assign(headers, { Origin: ORIGIN, 'Content-Type': 'application/json' })
      const res = await portal.fetch(ORIGIN + '/partner/v1' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const set = res.headers.get('Set-Cookie')?.split(';')[0].split('=')
      if (set) jar.set(set[0], set[1])
      const text = await res.text()
      return { status: res.status, body: (text ? JSON.parse(text) : null) as any }
    }
    return {
      call,
      send: (phone: string, extra: object = {}) =>
        call('/phone/code', { phone, consent: true, ...extra }),
      verify: (challengeId: string, code: string, register?: object) =>
        call('/phone/code/verify', { challengeId, code, ...(register ? { register } : {}) }),
    }
  }
  return { w, browser }
}

type Sent = {
  to: string
  type: string
  template: { components: { parameters: { text: string }[] }[] }
}
const templates = (w: World) => (w.sent as unknown as Sent[]).filter((m) => m.type === 'template')
const lastCode = (w: World) => templates(w).at(-1)!.template.components[0].parameters[0].text
const wrong = (code: string) => String((Number(code) + 1) % 1000000).padStart(6, '0')
const business = {
  type: 'company',
  name: 'ورشة النور',
  city: 'الرياض',
  service: 'صيانة مكيفات',
  consent: true,
}
const held = {
  name: 'ورشة قائمة',
  city: 'جدة',
  service: 'سباكة',
  expires: Date.now() + 3_600_000,
}
/** Lets a new code be asked for, without waiting out the minute. */
async function age(w: World) {
  const book = w.named('access/11/22')
  const state = await w.raw(book, 'access')
  for (const code of Object.values<any>(state.codes)) code.resendAt = Date.now() - 1
  for (const key of Object.keys(state.limits)) if (key.startsWith('otp-wait/')) delete state.limits[key]
  await w.writeRaw(book, 'access', state)
}

describe('portal ' + PORTAL + ' and the worker', { skip: sources.skip }, () => {
  test('TA-24 a new number registers with a code and the portal signs it in', async (t) => {
    const { w, browser } = await both(t)
    const tab = browser()
    assert.deepEqual((await tab.call('/phone/availability')).body, { enabled: true, code: true })
    const asked = await tab.send(A)
    assert.equal(asked.status, 200, JSON.stringify(asked.body))
    assert.equal(asked.body.from, '966530999475')
    assert.deepEqual(
      templates(w).map((m) => m.to),
      [A],
    )
    assert.ok(!JSON.stringify(asked.body).includes(lastCode(w)))
    const done = await tab.verify(asked.body.challengeId, lastCode(w), business)
    assert.deepEqual([done.status, done.body], [200, { existing: false }])
    assert.ok((await tab.call('/session')).body)
    const saved = await w.raw(w.room(A), 'partner-account')
    assert.deepEqual([saved.name, saved.type], [business.name, 'company'])
  })

  test('TA-24 an account already held signs in unchanged, and the code works once', async (t) => {
    const { w, browser } = await both(t)
    await w.writeRaw(w.room(A), 'partner-account', held)
    const tab = browser()
    const { challengeId } = (await tab.send(A)).body
    const code = lastCode(w)
    const done = await tab.verify(challengeId, code, business)
    assert.deepEqual([done.status, done.body], [200, { existing: true }])
    assert.ok((await tab.call('/session')).body)
    assert.deepEqual(await w.raw(w.room(A), 'partner-account'), held)
    const again = await tab.verify(challengeId, code)
    assert.deepEqual([again.status, again.body.error], [410, 'code_expired'])
  })

  test('TA-24 refusals of the worker reach the portal as the contract names them', async (t) => {
    const { w, browser } = await both(t)
    const mine = browser()
    const silent = await mine.call('/phone/code', { phone: A })
    assert.deepEqual([silent.status, silent.body.error], [422, 'consent_required'])
    assert.equal(templates(w).length, 0)

    const { challengeId } = (await mine.send(A)).body
    const code = lastCode(w)
    // Asked again too soon: the same request, no second message; replacing it must wait.
    assert.equal((await mine.send(A)).body.challengeId, challengeId)
    const early = await mine.send(A, { challengeId })
    assert.deepEqual([early.status, early.body.error], [429, 'resend_wait'])
    assert.equal(templates(w).length, 1)

    // Another browser, with a flow of its own, cannot spend this one's code.
    const theirs = browser()
    await theirs.send(B)
    const stolen = await theirs.verify(challengeId, code)
    assert.deepEqual([stolen.status, stolen.body.error], [403, 'other_browser'])
    const bare = await browser().verify(challengeId, code)
    assert.deepEqual([bare.status, bare.body.error], [403, 'other_browser'])

    // Five misses, as the portal's own stand-in counts them; then even the right code is dead.
    for (let i = 0; i < 5; i++) {
      const miss = await mine.verify(challengeId, wrong(code))
      assert.deepEqual([miss.status, miss.body.error], [422, 'wrong_code'])
    }
    const dead = await mine.verify(challengeId, code)
    assert.deepEqual([dead.status, dead.body.error], [429, 'too_many_attempts'])
    assert.equal((await mine.call('/session')).body, null)
  })

  test('TA-24 a replaced code is the only one that works', async (t) => {
    const { w, browser } = await both(t)
    const tab = browser()
    const { challengeId } = (await tab.send(A)).body
    const first = lastCode(w)
    await age(w)
    const renewed = await tab.send(A, { challengeId })
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body))
    assert.equal(templates(w).length, 2)
    const second = lastCode(w)
    if (first !== second)
      assert.equal(
        (await tab.verify(renewed.body.challengeId, first, business)).body.error,
        'wrong_code',
      )
    assert.equal((await tab.verify(renewed.body.challengeId, second, business)).status, 200)
  })

  test('TA-24 an unknown number gets no session without a registration', async (t) => {
    const { w, browser } = await both(t)
    const tab = browser()
    const { challengeId } = (await tab.send(A)).body
    const done = await tab.verify(challengeId, lastCode(w))
    assert.deepEqual([done.status, done.body.error], [404, 'no_partner'])
    assert.equal((await tab.call('/session')).body, null)
  })

  test('TA-24 closed or an untrusted sender: the portal is told and nothing is sent', async (t) => {
    for (const over of [{}, { ...ON, PARTNER_OTP_SENDER_ID: '23' }]) {
      const { w, browser } = await both(t, over)
      const refused = await browser().send(A)
      assert.deepEqual([refused.status, refused.body.error], [503, 'code_disabled'])
      assert.equal(templates(w).length, 0)
    }
  })

  test('TA-24 an unconfirmed send is not reported as sent', async (t) => {
    const { w, browser } = await both(t)
    w.refuse(A, 500)
    const answer = await browser().send(A)
    assert.deepEqual([answer.status, answer.body], [503, { error: 'send_unconfirmed' }])
  })
})
