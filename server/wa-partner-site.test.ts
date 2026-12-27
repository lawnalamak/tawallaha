// TA-25 and TA-26: the website's partner form and the portal of 95e5717 in a real headless Chrome, against the
// real worker in workerd. A local HTTPS server answers as both sites, and every other name fails to
// resolve, so nothing leaves the machine. Meta is simulated and numbers are invented.
// Without Chrome or that commit the suite is skipped, not passed.
import { after, describe, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from '@playwright/test'
import { bundle, until, world, type World } from './wa-partner-harness'

const PORTAL = '95e5717'
/** The website as it was before the code box, which is what is published. */
const OLD_SITE = '29e4ed0'
const SITE = 'https://tawallaha.com'
const WORKER = 'https://tawallaha-wa-pilot.lawnalamak.workers.dev'
const ON = {
  PARTNER_OTP: 'on',
  PARTNER_OTP_TEMPLATE: 'tawallaha_login_code',
  PARTNER_OTP_SENDER_ID: '22',
}
const RELEASE = resolve('release/tawallaha-independent')

/** The portal as its host would compose it; codes only where the test opens them. */
const HOST = `
import { bindingSource } from './server/partner/binding'
import { partnerPortalObject } from './server/partner/durable-object'
import { bindingPhone } from './server/partner/phone'
import { bindingRegistry } from './server/partner/registry'
import { resendMailer } from './server/partner/resend'
export class LivePortal extends partnerPortalObject((env) => ({
  origins: ['${SITE}'],
  secret: 'test-only-secret',
  requests: bindingSource(env.WHATSAPP),
  registry: bindingRegistry(env.WHATSAPP),
  phone: { proofs: bindingPhone(env.WHATSAPP, { codes: env.PHONE_CODES === 'on' }), home: '/partners/portal/' },
  mailer: resendMailer('test-only-key', 'Tawallaha <codes@demo.example>'),
})) {}
export default { fetch: (request, env) => env.PORTAL.get(env.PORTAL.idFromName('portal')).fetch(request) }`

/** Built from git into a temporary directory; nothing of the portal is copied into the tree. */
async function prepare() {
  const dir = mkdtempSync(join(tmpdir(), 'site-' + PORTAL + '-'))
  const quiet = { stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] }
  try {
    const tar = execFileSync('git', ['archive', PORTAL, 'server', 'shared', 'src/portals/partner'], {
      maxBuffer: 64 * 1024 * 1024,
      ...quiet,
    })
    execFileSync('tar', ['-x', '-C', dir], { input: tar })
    mkdirSync(join(dir, 'old'))
    const site = execFileSync('git', ['archive', OLD_SITE, 'release/tawallaha-independent'], {
      maxBuffer: 64 * 1024 * 1024,
      ...quiet,
    })
    execFileSync('tar', ['-x', '-C', join(dir, 'old')], { input: site })
    symlinkSync(resolve('node_modules'), join(dir, 'node_modules'))
    execFileSync(
      'openssl',
      (
        'req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=tawallaha.test ' +
        '-keyout key.pem -out cert.pem'
      ).split(' '),
      { cwd: dir, ...quiet },
    )
    const browser = await chromium.launch({
      channel: process.env.PW_CHANNEL || 'chrome',
      args: ['--no-proxy-server'],
    })
    await browser.close()
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    return { skip: `needs Chrome, openssl and ${PORTAL}: ${String(error).split('\n')[0]}` }
  }
  execFileSync(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '-c', 'src/portals/partner/vite.config.ts'],
    { cwd: dir, ...quiet },
  )
  return { dir }
}
const ready = await prepare()
const dir = ready.dir!

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  png: 'image/png',
  woff2: 'font/woff2',
}
type Answer = { status: number; headers: Record<string, string | string[]>; body: Buffer }
async function file(path: string): Promise<Answer> {
  const body = await readFile(path).catch(() => undefined)
  if (!body) return { status: 404, headers: {}, body: Buffer.from('') }
  const type = TYPES[path.split('.').at(-1)!] ?? 'application/octet-stream'
  return { status: 200, headers: { 'content-type': type }, body }
}
type Fetch = (url: string, init: object) => Promise<Response>
async function forward(send: Fetch, origin: string, req: IncomingMessage, body?: Buffer) {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(req.headers))
    if (!['host', 'connection', 'content-length', 'accept-encoding'].includes(name))
      headers[name] = String(value)
  const res = await send(origin + req.url, {
    method: req.method,
    headers,
    body,
    redirect: 'manual',
  })
  const out: Answer['headers'] = {}
  res.headers.forEach((value, name) => void (out[name] = value))
  const cookies = res.headers.getSetCookie()
  if (cookies.length) out['set-cookie'] = cookies
  delete out['content-encoding']
  delete out['content-length']
  return { status: res.status, headers: out, body: Buffer.from(await res.arrayBuffer()) }
}

/** Both sites on one local port: what each test connects behind them. */
let answer: (req: IncomingMessage, body?: Buffer) => Promise<Answer>
/** Every post the browser made to the worker's public path, with the origin it named. */
let posts: { fields: Record<string, string>; origin?: string }[] = []

let browser: Browser | undefined
let server: ReturnType<typeof createServer> | undefined
if (ready.dir) {
  server = createServer(
    { key: await readFile(join(dir, 'key.pem')), cert: await readFile(join(dir, 'cert.pem')) },
    (req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        answer(req, chunks.length ? Buffer.concat(chunks) : undefined).then(
          (a) => res.writeHead(a.status, a.headers).end(a.body),
          () => res.writeHead(500).end(),
        )
      })
    },
  )
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  const at = '127.0.0.1:' + (server.address() as AddressInfo).port
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL || 'chrome',
    args: [
      '--no-proxy-server',
      '--ignore-certificate-errors',
      `--host-resolver-rules=MAP tawallaha.com ${at},MAP ${new URL(WORKER).host} ${at},MAP * ~NOTFOUND`,
    ],
  })
}
after(async () => {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  if (ready.dir) rmSync(ready.dir, { recursive: true, force: true })
})

let built: Promise<string> | undefined
const portalScript = () =>
  (built ??= bundle({
    stdin: { contents: HOST, resolveDir: dir, loader: 'ts' },
    nodePaths: [resolve('node_modules')],
  }))

type Setup = { codes?: boolean; portalCodes?: boolean; mobile?: boolean; published?: boolean }
async function open(t: TestContext, setup: Setup = {}) {
  const { codes = true, portalCodes = codes, mobile = false, published = false } = setup
  const w = await world(t, { TASKS_ORIGIN: WORKER, ...(codes ? ON : {}) }, undefined, {
    workers: [
      {
        name: 'live',
        script: await portalScript(),
        modules: true,
        compatibilityDate: '2025-12-01',
        bindings: { PHONE_CODES: portalCodes ? 'on' : 'off' },
        durableObjects: { PORTAL: { className: 'LivePortal', useSQLite: true } },
        serviceBindings: { WHATSAPP: { name: 'wa', entrypoint: 'partnerRequests' } },
        outboundService: () => {
          throw new Error('The portal reached outside')
        },
      },
    ],
  })
  const portal = (await w.mf.getWorker('live')) as unknown as { fetch: Fetch }
  posts = []
  const site = published ? join(dir, 'old/release/tawallaha-independent') : RELEASE
  answer = async (req, body) => {
    const path = req.url!.split('?')[0]
    if (req.headers.host === new URL(WORKER).host) {
      if (req.method === 'POST' && path === '/partners/access')
        posts.push({
          fields: Object.fromEntries(new URLSearchParams(body!.toString())),
          origin: req.headers.origin,
        })
      return forward((u, i) => w.mf.dispatchFetch(u, i as never) as never, WORKER, req, body)
    }
    if (path.startsWith('/partner/v1/')) return forward((u, i) => portal.fetch(u, i), SITE, req, body)
    if (path === '/partners/portal/') return file(join(dir, 'dist/partner-portal/index.html'))
    if (path.startsWith('/partners/portal/'))
      return file(join(dir, 'dist/partner-portal', path.slice('/partners/portal/'.length)))
    if (path === '/partners' || path === '/privacy') return file(join(site, path + '.html'))
    return file(join(site, path))
  }
  const context = await browser!.newContext({
    ignoreHTTPSErrors: true,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    ...(mobile ? { hasTouch: true, isMobile: true } : {}),
  })
  t.after(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const crashes: string[] = []
  page.on('pageerror', (e) => crashes.push(e.message))
  t.after(() => assert.deepEqual(crashes, []))
  return { w, page }
}

type Sent = {
  to: string
  type: string
  template: { components: { parameters: { text: string }[] }[] }
}
const templates = (w: World) => (w.sent as unknown as Sent[]).filter((m) => m.type === 'template')
const lastCode = (w: World) => templates(w).at(-1)!.template.components[0].parameters[0].text
const wrong = (code: string) => String((Number(code) + 1) % 1000000).padStart(6, '0')
const held = {
  name: 'ورشة قائمة',
  city: 'جدة',
  service: 'سباكة',
  expires: Date.now() + 3_600_000,
}
/** Lets a new code be asked for, without waiting out the minute. */
async function due(w: World) {
  const book = w.named('access/11/22')
  const state = await w.raw(book, 'access')
  for (const code of Object.values<any>(state.codes)) code.resendAt = Date.now() - 1
  for (const key of Object.keys(state.limits)) if (key.startsWith('otp-wait/')) delete state.limits[key]
  await w.writeRaw(book, 'access', state)
}

const codeBox = (page: Page) => page.getByLabel(/أوافق أن يرسل لي تولاها رمز تحقق/)
const saveBox = (page: Page) => page.getByLabel(/أوافق على حفظ ملف نشاطي/)
const button = (page: Page, name: string) => page.getByRole('button', { name })
const narrow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
/** The website's form, filled and agreed to save, the code box left alone. */
async function website(page: Page, mode: 'join' | 'login', phone = '0500000001') {
  await page.goto(SITE + '/partners' + (mode === 'login' ? '#login' : ''))
  if (mode === 'join') {
    await page.getByLabel('اسم النشاط أو اسمك').fill('ورشة النور')
    await page.getByLabel('المدينة').fill('الرياض')
    await page.getByLabel('الخدمة').fill('صيانة مكيفات')
    await saveBox(page).check()
  }
  await page.getByLabel('رقم واتساب النشاط').fill(phone)
}
const submit = (page: Page) => button(page, 'متابعة للتحقق').click()
const heading = (page: Page, name: string) => page.getByRole('heading', { name }).waitFor()
const PERMIT = /أوافق أن ترسل تولاها رمز التحقق/
/** The portal's own registration, filled and agreed to save; the code permission left alone. */
async function portalRegistration(page: Page) {
  await page.getByLabel('اسم النشاط').fill('ورشة البوابة')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('تكييف')
  await page.getByLabel('رقم الجوال').fill('0500000001')
  await page.getByLabel(/أوافق على حفظ بيانات نشاطي/).check()
}
/** The portal's registration, sent by a portal that was not composed for codes. */
async function refusedForTheBox(page: Page) {
  await page.goto(SITE + '/partners/portal/#/register')
  await portalRegistration(page)
  await page
    .getByLabel(/البريد الإلكتروني/)
    .last()
    .fill('shop@demo.example')
  await button(page, 'أنشئ الحساب وتحقق').click()
  await heading(page, 'وافق على إرسال الرمز')
}
/** The website's number, 0500000001, as the worker writes it. */
const PHONE = '966500000001'

describe('the website form and portal ' + PORTAL + ' in Chrome', { skip: ready.skip }, () => {
  test('TA-25 join without an email, on a phone: box, code, a second code, the account', async (t) => {
    const { w, page } = await open(t, { mobile: true })
    await website(page, 'join')
    assert.equal(await page.getByLabel(/البريد الإلكتروني/).getAttribute('required'), null)
    assert.ok(await narrow(page))
    // Without the box the browser itself keeps the form: nothing reaches the worker.
    await submit(page)
    assert.ok(await codeBox(page).evaluate((e: HTMLInputElement) => !e.validity.valid))
    assert.equal(posts.length, 0)

    await codeBox(page).check()
    await submit(page)
    await heading(page, 'أدخل رمز التحقق')
    assert.equal(posts[0].origin, SITE)
    assert.equal(posts[0].fields.code_consent, 'yes')
    assert.ok(await narrow(page))
    const first = lastCode(w)

    // Too soon: the same page says so, and nothing goes.
    await button(page, 'أرسل رمزًا جديدًا على واتساب').click()
    await page.getByText('انتظر دقيقة').waitFor()
    assert.equal(templates(w).length, 1)

    await due(w)
    await button(page, 'أرسل رمزًا جديدًا على واتساب').click()
    await page.getByText('أرسلنا رمزًا جديدًا').waitFor()
    assert.equal(templates(w).length, 2)
    assert.ok(posts.slice(1).every((p) => p.origin === WORKER && p.fields.mode === 'resend'))
    const second = lastCode(w)
    if (first !== second) {
      await page.getByLabel('الرمز').fill(first)
      await button(page, 'تأكيد').click()
      await page.getByText('الرمز غير صحيح.').waitFor()
    }
    await page.getByLabel('الرمز').fill(second)
    await button(page, 'تأكيد').click()
    await page.waitForURL(/\/partner\/[a-f0-9]+\/[a-f0-9]{32}$/)
    await heading(page, 'حساب الشريك')
    const saved = await w.raw(w.room(PHONE), 'partner-account')
    assert.deepEqual([saved.name, saved.email], ['ورشة النور', undefined])
  })

  test('TA-25 sign-in without an email: the box is asked here too', async (t) => {
    const { w, page } = await open(t)
    await w.writeRaw(w.room(PHONE), 'partner-account', held)
    await website(page, 'login')
    assert.ok(await codeBox(page).isVisible())
    assert.ok(!(await saveBox(page).isVisible()))
    await submit(page)
    assert.equal(posts.length, 0)
    await codeBox(page).check()
    await submit(page)
    await heading(page, 'أدخل رمز التحقق')
    assert.deepEqual([posts[0].fields.mode, posts[0].fields.code_consent], ['login', 'yes'])
    await page.getByLabel('الرمز').fill(wrong(lastCode(w)))
    await button(page, 'تأكيد').click()
    await page.getByText('الرمز غير صحيح.').waitFor()
    await page.getByLabel('الرمز').fill(lastCode(w))
    await button(page, 'تأكيد').click()
    await page.waitForURL(/\/partner\//)
    await heading(page, 'حساب الشريك')
  })

  test('TA-25 sign-in to an account saved with an email says to type it', async (t) => {
    const { w, page } = await open(t)
    await w.writeRaw(w.room(PHONE), 'partner-account', { ...held, email: 'shop@demo.example' })
    await website(page, 'login')
    const email = page.getByLabel('البريد الإلكتروني (إذا سجّلت به)')
    await email.waitFor()
    await page.getByText('وبريدك إذا سجّلت به').waitFor()
    await codeBox(page).check()
    await submit(page)
    await page.getByLabel('الرمز').fill(lastCode(w))
    await button(page, 'تأكيد').click()
    await heading(page, 'ما قدرت أفتح الحساب')
    await page.getByText('إذا سجّلت ببريد فاكتبه').waitFor()

    await due(w)
    await website(page, 'login')
    await email.fill('shop@demo.example')
    await codeBox(page).check()
    await submit(page)
    await page.getByLabel('الرمز').fill(lastCode(w))
    await button(page, 'تأكيد').click()
    await page.waitForURL(/\/partner\//)
    await heading(page, 'حساب الشريك')
  })

  test('TA-25 codes closed: both forms end at the ready message and claim no code', async (t) => {
    const { w, page } = await open(t, { codes: false })
    for (const mode of ['join', 'login'] as const) {
      await website(page, mode)
      await codeBox(page).check()
      await submit(page)
      await heading(page, 'أكّد رقم واتساب النشاط')
      await page.getByText('ما أرسلنا لك رمزًا').waitFor()
      const link = await page.getByRole('link', { name: 'متابعة في واتساب' }).getAttribute('href')
      assert.match(link!, /^https:\/\/wa\.me\/966530999475\?text=/)
      assert.equal(await page.getByLabel('الرمز').count(), 0)
    }
    assert.equal(templates(w).length, 0)
  })

  test('TA-25 portal: registers with a code, resends it, then signs in again', async (t) => {
    const { w, page } = await open(t)
    await page.clock.install()
    await page.goto(SITE + '/partners/portal/#/register')
    await portalRegistration(page)
    await page.getByLabel(PERMIT).check()
    await button(page, 'أرسل الرمز على واتساب').click()
    await heading(page, 'أدخل الرمز')
    assert.equal(templates(w).length, 1)
    const resend = page.getByRole('button', { name: /أعد إرسال الرمز/ })
    assert.ok(await resend.isDisabled())
    // The portal's button waits out its minute on the page's clock; the worker's is set aside too.
    await page.clock.fastForward('01:05')
    await due(w)
    await resend.click()
    await page.getByText('أرسلنا رمزًا جديدًا. السابق لم يعد يعمل.').waitFor()
    assert.equal(templates(w).length, 2)
    await page.getByLabel('رمز التحقق').fill(lastCode(w))
    await button(page, 'تأكيد الرمز').click()
    await page.getByRole('heading', { level: 1, name: 'الرئيسية' }).waitFor()
    assert.equal((await w.raw(w.room(PHONE), 'partner-account')).name, 'ورشة البوابة')

    await page.context().clearCookies()
    await page.evaluate(() => sessionStorage.clear())
    await due(w)
    await page.goto(SITE + '/partners/portal/#/login')
    await page.reload()
    await page.getByLabel('رقم الجوال').fill('0500000001')
    await page.getByLabel(PERMIT).check()
    await button(page, 'أرسل الرمز على واتساب').click()
    await heading(page, 'أدخل الرمز')
    await page.getByLabel('رمز التحقق').fill(lastCode(w))
    await button(page, 'تأكيد الرمز').click()
    await page.getByRole('heading', { level: 1, name: 'الرئيسية' }).waitFor()
    assert.equal(posts.length, 0)
  })

  test('TA-25 portal with codes closed keeps both earlier paths and sends nothing', async (t) => {
    const { w, page } = await open(t, { codes: false })
    await page.goto(SITE + '/partners/portal/#/register')
    await portalRegistration(page)
    assert.equal(await page.getByLabel(PERMIT).count(), 0)
    await page
      .getByLabel(/البريد الإلكتروني/)
      .last()
      .fill('shop@demo.example')
    await button(page, 'أنشئ الحساب وتحقق').click()
    await heading(page, 'أكّد رقم واتساب النشاط')
    assert.equal(posts[0].fields.code_consent, undefined)
    assert.equal(await page.getByText('رمزًا').count(), 0)

    await page.goto(SITE + '/partners/portal/#/login')
    await page.getByLabel('رقم الجوال').fill('0500000001')
    await button(page, 'تحقق عبر واتساب').click()
    const link = page.locator('a[href^="https://wa.me/966530999475"]')
    await link.waitFor()
    assert.equal(templates(w).length, 0)
  })

  test('TA-26 a portal composed without codes: the box is asked, then one code', async (t) => {
    const { w, page } = await open(t, { portalCodes: false, mobile: true })
    await refusedForTheBox(page)
    assert.ok(await narrow(page))
    assert.equal(posts[0].fields.code_consent, undefined)
    assert.equal(templates(w).length, 0)
    // The browser keeps the form until the box is ticked.
    await button(page, 'أرسل الرمز على واتساب').click()
    assert.ok(await codeBox(page).evaluate((e: HTMLInputElement) => !e.validity.valid))
    assert.equal(posts.length, 1)
    await codeBox(page).check()
    await button(page, 'أرسل الرمز على واتساب').click()
    await heading(page, 'أدخل رمز التحقق')
    assert.deepEqual([posts[1].origin, posts[1].fields.step], [WORKER, 'code'])
    assert.equal(templates(w).length, 1)
    await page.getByLabel('الرمز').fill(lastCode(w))
    await button(page, 'تأكيد').click()
    await heading(page, 'حساب الشريك')
    assert.equal((await w.raw(w.room(PHONE), 'partner-account')).name, 'ورشة البوابة')
  })

  test('TA-26 the same portal, without a code: a message from the partner opens the account', async (t) => {
    const { w, page } = await open(t, { portalCodes: false })
    await refusedForTheBox(page)
    await button(page, 'أكمل برسالة أرسلها أنا، بلا رمز').click()
    await heading(page, 'أكّد رقم واتساب النشاط')
    const href = await page.getByRole('link', { name: 'متابعة في واتساب' }).getAttribute('href')
    assert.equal(templates(w).length, 0)
    const before = w.texts(PHONE).length
    await w.say(PHONE, new URL(href!).searchParams.get('text')!)
    await until(async () => w.texts(PHONE).length > before, 'the private link')
    const link = w
      .texts(PHONE)
      .at(-1)!
      .match(/https:\/\/\S+\/partner\/\S+/)![0]
    await page.goto(link)
    await page.locator('input[value="ورشة البوابة"]').waitFor()
  })

  test('TA-26 the published form, which has no box, still finishes', async (t) => {
    const { w, page } = await open(t, { published: true })
    await website(page, 'join')
    assert.equal(await codeBox(page).count(), 0)
    await page.getByLabel('البريد الإلكتروني').fill('shop@demo.example')
    await submit(page)
    await heading(page, 'وافق على إرسال الرمز')
    assert.equal(templates(w).length, 0)
    await codeBox(page).check()
    await button(page, 'أرسل الرمز على واتساب').click()
    await page.getByLabel('الرمز').fill(lastCode(w))
    await button(page, 'تأكيد').click()
    await heading(page, 'حساب الشريك')
    const saved = await w.raw(w.room(PHONE), 'partner-account')
    assert.deepEqual([saved.name, saved.email], ['ورشة النور', 'shop@demo.example'])
  })
})
