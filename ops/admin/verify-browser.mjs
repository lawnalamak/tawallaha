// The owner's journey in a real browser against the real entry: web gateway → host.ts → durable storage.
// The same entry is then given a bound read source. Everything runs on this machine. The browser's requests for tawallaha.com are answered by Miniflare and never
// leave; names, address and password are invented. Build the console first (see README.md).
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { page as pageOf, requestFigures, userFigures } from './stand-in.mjs'

const require = createRequire(new URL('../../src/portals/admin/package.json', import.meta.url))
const { chromium, devices, expect } = require('@playwright/test')

const base = resolve(process.argv[2] ?? '.')
const origin = 'https://tawallaha.com'
/** Derived ids, as the contract has them. */
const RQ = 'rq_' + 'abcd'.repeat(6)
const US = 'us_' + 'abcd'.repeat(6)
const DETAIL = '/v1/requests/' + RQ
const here = fileURLToPath(new URL('.', import.meta.url))
const bundle = async (options) =>
  (await build({ bundle: true, write: false, format: 'esm', external: ['node:*'], ...options })).outputFiles[0].text
// Test build only: the same entry with a route that moves the server's clock, to reach the idle limit.
const adminScript = await bundle({
  stdin: {
    resolveDir: here,
    contents: `
      import worker, {AdminIdentity as Real} from '../../src/portals/admin/server/host.ts'
      const real = Date.now.bind(Date)
      let offset = 0
      Date.now = () => real() + offset
      export class AdminIdentity extends Real {
        fetch(request) {
          const url = new URL(request.url)
          if (url.pathname !== '/api/admin/__clock') return super.fetch(request)
          offset += Number(url.searchParams.get('add'))
          return new Response(null, {status: 204})
        }
      }
      export default worker
    `,
  },
})
const webScript = await bundle({ entryPoints: [here + 'web-gateway.ts'] })
// Stands for the other side of docs/portals/admin/READ_BINDING.md: the read paths on a named entrypoint only.
const sourceScript = `
  import {WorkerEntrypoint} from 'cloudflare:workers'
  export class AdminRead extends WorkerEntrypoint { fetch(request) { return this.env.RECORDS.fetch(request) } }
  export default { fetch: () => new Response('public surface') }
`
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff' }

const noNetwork = () => {
  throw Error('External calls prohibited')
}
/** `records` answers for a bound read source; without it the deployment has none. */
function deployment(setup, records) {
  return new Miniflare({
    workers: [
      {
        name: 'web',
        modules: true,
        script: webScript,
        compatibilityDate: '2025-12-01',
        serviceBindings: { ADMIN: 'admin', ASSETS: () => new Response('public site') },
        outboundService: noNetwork,
      },
      {
        name: 'admin',
        modules: true,
        script: adminScript,
        compatibilityDate: '2025-12-01',
        compatibilityFlags: ['nodejs_compat'],
        durableObjects: { ADMIN_IDENTITY: { className: 'AdminIdentity', useSQLite: true } },
        outboundService: noNetwork,
        serviceBindings: {
          ...(records ? { ADMIN_SOURCE: { name: 'source', entrypoint: 'AdminRead' } } : {}),
          ASSETS: (request) => {
            const path = new URL(request.url).pathname
            const file = path + (path.endsWith('/') ? 'index.html' : '')
            return new Response(readFileSync(base + '/dist/admin-site' + file), {
              headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' },
            })
          },
        },
        bindings: {
          ADMIN_SEAL_KEY: randomBytes(32).toString('hex'),
          ADMIN_OWNER_SETUP: JSON.stringify(setup),
          ...(records ? { ADMIN_SOURCE_SERVES: 'requests,users,partners,requestDetail' } : {}),
        },
      },
      ...(records
        ? [{ name: 'source', modules: true, script: sourceScript, compatibilityDate: '2025-12-01', serviceBindings: { RECORDS: records }, outboundService: noNetwork }]
        : []),
    ],
  })
}

/** A fresh deployment, a browser page that can only reach it, and an owner who has activated the account. */
async function arrive(browser, label, device, records) {
  const token = randomBytes(32).toString('base64url')
  const email = 'owner@example.invalid'
  const password = randomBytes(20).toString('hex')
  const mf = deployment({ email, digest: createHash('sha256').update(token).digest('base64url'), expiresAt: Date.now() + 3600000 }, records)
  const context = await browser.newContext(device)
  const problems = []
  let offset = 0
  const close = async () => {
    await context.close()
    await mf.dispose()
  }
  try {
    await context.route('**/*', async (route) => {
      const request = route.request()
      if (new URL(request.url()).origin !== origin) {
        problems.push('left the machine: ' + request.url())
        return route.abort()
      }
      const headers = Object.fromEntries(
        Object.entries(await request.allHeaders()).filter(([name]) => !name.startsWith(':') && name !== 'host'),
      )
      headers['cf-connecting-ip'] = '203.0.113.7'
      const reply = await mf.dispatchFetch(request.url(), {
        method: request.method(),
        headers,
        body: request.postDataBuffer() ?? undefined,
        redirect: 'manual',
      })
      const out = Object.fromEntries(reply.headers)
      delete out['content-encoding']
      delete out['content-length']
      if (reply.headers.getSetCookie().length) out['set-cookie'] = reply.headers.getSetCookie().join('\n')
      await route.fulfill({ status: reply.status, headers: out, body: Buffer.from(await reply.arrayBuffer()) })
    })
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(String(e)))
    // The server's refusals are answers; the browser's own line about them is not a fault of the page.
    page.on('console', (m) => m.type() === 'error' && !/^Failed to load resource/.test(m.text()) && problems.push(m.text()))
    await page.clock.install()

    const shift = async (minutes) => {
      offset += minutes * 60000
      assert.equal((await mf.dispatchFetch(origin + '/api/admin/__clock?add=' + minutes * 60000)).status, 204)
    }
    let secret = ''
    const code = (step = 0) => {
      const bits = Array.from(secret, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(x).toString(2).padStart(5, '0')).join('')
      const counter = Buffer.alloc(8)
      counter.writeBigUInt64BE(BigInt(Math.floor((Date.now() + offset) / 30000) + step))
      const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))).update(counter).digest()
      return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0')
    }
    const login = page.getByTestId('login')
    const signOut = page.getByRole('button', { name: 'خروج' })
    const pass = (name) => console.log('PASS', label, name)

    // An invitation link pasted into a tab that already shows the sign-in screen: only the fragment changes.
    await page.goto(origin + '/admin/')
    await expect(login).toBeVisible()
    await page.evaluate(() => (window.sameDocument = true))
    await page.goto(origin + '/admin/#/invite/' + token)
    await expect(page.getByLabel('رمز الدعوة')).toHaveValue(token)
    assert.equal(await page.evaluate(() => window.sameDocument), true, 'the tab reloaded')
    await expect(page).toHaveURL(origin + '/admin/#/')
    pass('invitation link into an open tab')

    await page.getByLabel('كلمة مرور جديدة').fill(password)
    await page.getByLabel('تأكيد كلمة المرور').fill(password)
    await page.getByRole('button', { name: 'متابعة' }).click()
    await page.getByRole('button', { name: 'تعذر المسح؟ أدخل المفتاح يدويًا' }).click()
    secret = (await page.getByTestId('totp-secret').innerText()).replace(/\s/g, '')
    await page.getByLabel('رمز التحقق').fill(code())
    await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
    await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
    await expect(signOut).toHaveCount(0)
    pass('first owner activation, not signed in by it')

    const signIn = async (step) => {
      await page.getByLabel('البريد الإلكتروني').fill(email)
      await page.getByLabel(/^كلمة المرور/).fill(password)
      await page.locator('form button.primary').click()
      await page.getByLabel('رمز التحقق').fill(code(step))
      await page.getByRole('button', { name: 'تحقق ودخول' }).click()
      await expect(signOut).toBeVisible()
    }
    return { mf, context, page, problems, shift, signIn, login, signOut, pass, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function journey(browser, label, device) {
  const { mf, context, page, problems, shift, signIn, login, signOut, pass, close } = await arrive(browser, label, device)
  try {
    // A code is good once, so sign-in takes the next one.
    await signIn(1)
    await expect(page.getByTestId('who')).toContainText('مالك تولاها')
    await page.goto(origin + '/admin/#/staff')
    await page.reload()
    await expect(signOut).toBeVisible()
    await expect(page).toHaveURL(origin + '/admin/#/staff')
    await page.goto(origin + '/admin/#/')
    pass('sign-in, deep link and reload')

    const poll = async () => {
      const reply = page.waitForResponse((r) => r.url() === origin + '/api/admin/session')
      await page.clock.fastForward(15000)
      return (await reply).status()
    }
    // Let the page finish loading first: moving the page's clock also fires the request timeout of a call in flight.
    const recent = page.getByRole('heading', { name: 'آخر محاولات الدخول' })
    await expect(recent).toBeVisible()
    await poll()
    await poll()
    // 20 idle minutes, a click, 20 more: 40 in all, alive only if the click reached the server's idle clock.
    await shift(20)
    await recent.click()
    assert.equal(await poll(), 200)
    await shift(20)
    assert.equal(await poll(), 200, 'real use did not renew the idle limit')
    await expect(signOut).toBeVisible()
    pass('real use keeps the session past 30 minutes')

    // Untouched from here: the console keeps polling, and that must not count.
    await shift(11)
    await expect(async () => {
      await page.clock.fastForward(15000)
      await expect(login).toBeVisible({ timeout: 1000 })
    }).toPass()
    await expect(signOut).toHaveCount(0)
    await page.reload()
    await expect(login).toBeVisible()
    pass('an untouched screen is closed after 30 minutes and stays closed')

    await signIn(0)
    const cookie = (await context.cookies(origin)).find((c) => c.name === '__Host-admin_session')
    assert.ok(cookie && cookie.secure && cookie.httpOnly && cookie.sameSite === 'Strict')
    await signOut.click()
    await expect(login).toContainText('تم تسجيل الخروج.')
    await page.reload()
    await expect(login).toBeVisible()
    await expect(signOut).toHaveCount(0)
    const replay = await mf.dispatchFetch(origin + '/api/admin/session', {
      headers: { 'x-admin-request': '1', cookie: cookie.name + '=' + cookie.value },
    })
    assert.equal(replay.status, 401)
    pass('sign-out ends the session on the server')

    assert.deepEqual(problems, [])
  } finally {
    await close()
  }
}

/** The same console with a read source bound: what it shows while the source answers, and when it stops. */
async function connected(browser, label, device) {
  const at = Date.now() - 1000
  const answer = (rows) => ({ rows, asOf: Date.now(), since: 0 })
  const data = {
    '/v1/requests/query': () => pageOf([{ id: RQ, status: 'new', userId: US, createdAt: at, updatedAt: at, category: 'plumbing', city: 'الرياض', need: 'سباك 0501234567', message: 'SECRET-CHAT' }]),
    '/v1/requests/figures': requestFigures,
    '/v1/users/query': () => pageOf([{ id: US, phone: '966501234567', name: 'SECRET-NAME', createdAt: at }]),
    '/v1/users/figures': userFigures,
    '/v1/partners': () => answer([{ id: 'pt_aaaa', name: 'شركة وهمية', kind: 'company', status: 'verified', available: true }, { id: 'pt_bbbb', name: 'SECRET-PERSON', kind: 'individual' }]),
    [DETAIL]: () => ({ contacts: [{ partnerName: 'شركة وهمية', partnerKind: 'company', status: 'delivered', at }], offers: [{ price: 150, currency: 'SAR', partnerName: 'SECRET-PERSON', partnerKind: 'individual' }] }),
  }
  let down = false
  const records = async (request) => {
    const body = data[new URL(request.url).pathname]
    return new Response(down || !body ? '{}' : JSON.stringify(body()), { status: down ? 500 : body ? 200 : 404, headers: { 'content-type': 'application/json' } })
  }
  const { page, problems, shift, signIn, signOut, login, pass, close } = await arrive(browser, label, device, records)
  try {
    const content = page.locator('.content')
    const rows = page.locator('.content tbody tr')
    const card = (name) => page.locator('.kpi').filter({ has: page.getByText(name, { exact: true }) })
    const clean = async () => {
      const text = await page.locator('body').innerText()
      for (const secret of ['SECRET', '501234567']) assert.ok(!text.includes(secret), 'the page shows ' + secret)
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(wide <= 1, page.url() + ' scrolls sideways by ' + wide)
    }
    await signIn(1)
    await expect(card('الطلبات الحالية').locator('strong')).toHaveText('1')
    await expect(page.getByTestId('sources')).toContainText('المصدر غير مربوط')
    await clean()
    await card('الطلبات الحالية').click()
    await expect(rows).toHaveCount(1)
    await expect(content).toContainText(RQ)
    // The card opens the list filtered to every open stage: say how many, never the raw codes.
    const chosen = await page.getByRole('combobox', { name: 'الحالة' }).locator('option:checked').innerText()
    assert.ok(!chosen.includes(','), 'the status filter shows ' + chosen)
    await clean()
    await page.goto(origin + '/admin/#/requests/' + RQ)
    await expect(content).toContainText('شركة وهمية')
    await expect(content).toContainText('150 SAR')
    await clean()
    await page.goto(origin + '/admin/#/users')
    await expect(rows).toHaveCount(1)
    await clean()
    await rows.first().getByRole('link').click()
    await expect(content).toContainText('•••67')
    await clean()
    await page.goto(origin + '/admin/#/partners')
    await expect(rows).toHaveCount(2)
    await clean()
    pass('a bound source fills the lists, details and counts, masked')

    down = true
    await page.goto(origin + '/admin/#/requests')
    await page.reload()
    await expect(content.locator('[role=alert]').first()).toContainText('مصدر البيانات غير متاح')
    await expect(rows).toHaveCount(0)
    await clean()
    await page.goto(origin + '/admin/#/')
    await expect(card('الطلبات الحالية').locator('strong')).toHaveText('المصدر غير متاح')
    await clean()
    await signOut.click()
    await expect(login).toBeVisible()
    // A code is good once: a minute later there is a fresh one.
    await shift(1)
    await signIn(0)
    await expect(card('الطلبات الحالية').locator('strong')).toHaveText('المصدر غير متاح')
    pass('source down: said plainly, no number, and the owner still signs in')

    assert.deepEqual(problems, [])
  } finally {
    await close()
  }
}

// Belt and braces: no host name resolves, so nothing can reach a real server even if a route were missed.
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
try {
  await journey(browser, 'desktop', devices['Desktop Chrome'])
  await journey(browser, 'mobile', devices['Pixel 7'])
  await connected(browser, 'desktop', devices['Desktop Chrome'])
  await connected(browser, 'mobile', devices['Pixel 7'])
} finally {
  await browser.close()
}
