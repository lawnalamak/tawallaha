/**
 * The default (production) build, with no backend behind it except what a test stubs.
 * It must report the missing service plainly and never show a session it was not given.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test as base, type Page } from '@playwright/test'
import { SimulatorGateway } from '../../src/portals/partner/data/simulator/gateway'
import { noSideScroll, press } from './helpers'

const SERVER = 'http://127.0.0.1:4341'
// Failed requests are the point here, so only script crashes fail a test.
const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use) => {
      const crashes: string[] = []
      page.on('pageerror', (e) => crashes.push(e.message))
      await use()
      expect(crashes).toEqual([])
      await noSideScroll(page)
    },
    { auto: true },
  ],
})
test.use({ baseURL: SERVER })

const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'الرئيسية' })
/** Nobody is signed in, and the host says a code can be sent. */
async function signedOut(page: Page) {
  await page.route('**/partner/v1/session', (r) => r.fulfill({ json: null }))
  await page.route('**/partner/v1/availability', (r) => r.fulfill({ json: { email: true } }))
}
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
const challenge = () => ({ challengeId: 'c1', expiresAt: later(600_000), resendAt: later(60_000) })

async function askCode(page: Page) {
  await page.goto('/#/login/email')
  await page.getByLabel('البريد الإلكتروني').fill('owner@example.com')
  await press(page, 'أرسل رمز التحقق')
}

test('the default build carries no simulator, demo account or demo code', async ({ page }) => {
  const assets = fileURLToPath(new URL('../../dist/partner-portal-server/assets', import.meta.url))
  const code = readdirSync(assets)
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(`${assets}/${f}`, 'utf8'))
    .join('')
  // Strings that exist only in the simulator and its seed data.
  for (const mark of [
    'owner@demo.example',
    'tawallaha.partner.sim',
    'برودة الدار',
    'demo-code',
    'demo-title',
  ])
    expect(code.includes(mark), mark).toBe(false)
  await signedOut(page)
  await page.goto('/#/login/email')
  await expect(page.getByLabel('البريد الإلكتروني')).toBeVisible()
  await expect(page.getByText('جرّب بحساب تجريبي')).toHaveCount(0)
})

test('no session service at all: a clear error and no portal', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('الخدمة غير متاحة الآن')
  await expect(home(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'أعد المحاولة' })).toBeVisible()
})

for (const status of [404, 503]) {
  test(`sending a code answers ${status}: a clear error and no code step`, async ({ page }) => {
    await signedOut(page)
    await page.route('**/auth/email/start', (r) => r.fulfill({ status, body: 'x' }))
    await askCode(page)
    await expect(page.getByRole('alert')).toContainText('الخدمة غير متاحة الآن')
    await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toHaveCount(0)
    await expect(page.locator('.auth-mascot')).toBeVisible()
  })
}

test('a sent code is never shown, and a wrong one is explained', async ({ page }) => {
  await signedOut(page)
  await page.route('**/auth/email/start', (r) => r.fulfill({ json: challenge() }))
  await page.route('**/auth/email/verify', (r) =>
    r.fulfill({ status: 422, json: { error: 'wrong_code' } }),
  )
  await askCode(page)
  await expect(page.getByTestId('demo-code')).toHaveCount(0)
  await page.getByLabel('رمز التحقق').fill('123456')
  await press(page, 'تأكيد الرمز')
  await expect(page.getByRole('alert')).toContainText('الرمز غير صحيح')
})

test('"signed in" without a session cookie is not believed', async ({ page }) => {
  await signedOut(page)
  await page.route('**/auth/email/start', (r) => r.fulfill({ json: challenge() }))
  await page.route('**/auth/email/verify', (r) => r.fulfill({ json: { outcome: 'signed_in' } }))
  await askCode(page)
  await page.getByLabel('رمز التحقق').fill('123456')
  await press(page, 'تأكيد الرمز')
  await expect(page.getByRole('alert')).toContainText('الخدمة غير متاحة الآن')
  await expect(home(page)).toHaveCount(0)
})

test('sign-out that fails says so; one that works ends the session', async ({ page }) => {
  const source = new SimulatorGateway()
  const session = await source.signIn('biz_a')
  const workspace = await source.workspace()
  const dashboard = await source.dashboard()
  let open = true
  let working = false
  await page.route('**/partner/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/session')) return route.fulfill({ json: open ? session : null })
    if (path.endsWith('/workspace')) return route.fulfill({ json: workspace })
    if (path.endsWith('/dashboard')) return route.fulfill({ json: dashboard })
    if (path.endsWith('/session/end')) {
      if (!working) return route.fulfill({ status: 500, body: 'x' })
      open = false
      return route.fulfill({ status: 204 })
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto('/')
  await expect(home(page)).toBeVisible()
  const out = page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true })
  await out.click()
  await expect(page.getByRole('status')).toContainText('لم يتم تسجيل الخروج')
  await expect(page.getByRole('status')).toContainText('الخدمة غير متاحة الآن')
  await expect(home(page)).toBeVisible()
  working = true
  await out.click()
  await expect(page.getByRole('link', { name: 'البريد الإلكتروني', exact: true })).toBeVisible()
  await expect(home(page)).toHaveCount(0)
})
