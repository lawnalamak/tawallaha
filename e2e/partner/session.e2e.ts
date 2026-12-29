/**
 * TA-PARTNER-05: when the connection returns, the session is read again before anything is shown.
 * Each test fires `online` itself, long before the 15 second poll.
 */
import { expect, type Page } from '@playwright/test'
import { press } from './helpers'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const A = 'برودة الدار'
const B = 'مطبعة المسار'
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const signInScreen = (page: Page) => page.getByRole('heading', { name: 'دخول الشركاء' })
const reconnect = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
const answered = (page: Page, path: string) =>
  page.waitForResponse((r) => r.url().endsWith(`/partner/v1/${path}`))

async function signedIn(page: Page, server: LocalServer, business = 'biz_a') {
  await page.goto(server.whatsappLink(business))
  await expect(heading(page, 'الرئيسية')).toBeVisible()
}
/** The business profile form, on a server that takes its edits. */
async function profileForm(page: Page, server: LocalServer) {
  server.distribution.offered = true
  server.distribution.capabilities = ['profile']
  await signedIn(page, server)
  await open(page, 'business/profile')
  const name = page.getByLabel('اسم النشاط', { exact: true })
  await expect(name).toHaveValue(A)
  return name
}
/** Another tab of the same browser signs in: the cookie changes under the first one. */
async function switchInAnotherTab(page: Page, server: LocalServer) {
  const tab = await page.context().newPage()
  await signedIn(tab, server, 'biz_b')
  await tab.close()
}
async function open(page: Page, route: string) {
  await page.evaluate((hash) => void (location.hash = hash), `#/${route}`)
}
function gate() {
  let release!: () => void
  const opened = new Promise<void>((done) => (release = done))
  return { opened, release }
}

test('a session that ended is noticed when the connection returns', async ({ page, server }) => {
  await signedIn(page, server)
  server.endSessions()
  await reconnect(page)
  await expect(signInScreen(page)).toBeVisible()
  await expect(heading(page, 'الرئيسية')).toHaveCount(0)
  await expect(page.getByText(A)).toHaveCount(0)
})

test('401 on the workspace hides the content even while the session still answers', async ({
  page,
  server,
}) => {
  await signedIn(page, server)
  await page.route('**/partner/v1/workspace', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }),
  )
  await reconnect(page)
  await expect(page.getByRole('heading', { name: 'تعذّر تأكيد دخولك' })).toBeVisible()
  await expect(heading(page, 'الرئيسية')).toHaveCount(0)
  await expect(page.getByText(A)).toHaveCount(0)
  // It stays hidden through another reconnect, until the person asks again.
  const again = answered(page, 'session')
  await reconnect(page)
  await again
  await expect(heading(page, 'الرئيسية')).toHaveCount(0)
  await page.unroute('**/partner/v1/workspace')
  await press(page, 'أعد المحاولة')
  await expect(heading(page, 'الرئيسية')).toBeVisible()
})

test('another account: the session is read again before its name appears', async ({ page, server }) => {
  await signedIn(page, server)
  await open(page, 'business')
  await expect(heading(page, A)).toBeVisible()
  await switchInAnotherTab(page, server)

  const hold = gate()
  const asked = gate()
  await page.route('**/partner/v1/session', async (route) => {
    asked.release()
    await hold.opened
    await route.continue()
  })
  const workspace = answered(page, 'workspace')
  await reconnect(page)
  await asked.opened
  await (await workspace).finished()
  // Two painted frames after the data landed, with the session still unanswered.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await expect(heading(page, B)).toHaveCount(0)
  hold.release()
  await expect(heading(page, B)).toBeVisible()
  await expect(page.getByText(A)).toHaveCount(0)
})

test('a late answer for the previous account is never shown', async ({ page, server }) => {
  await signedIn(page, server)
  await open(page, 'business')
  const hold = gate()
  const held = gate()
  let first = true
  await page.route('**/partner/v1/workspace', async (route) => {
    if (!first) return route.continue()
    first = false
    const response = await route.fetch() // answered for the first account
    held.release()
    await hold.opened
    await route.fulfill({ response })
  })
  await reconnect(page)
  await held.opened
  await switchInAnotherTab(page, server)
  await reconnect(page)
  await expect(heading(page, B)).toBeVisible()
  const late = answered(page, 'workspace')
  hold.release()
  await (await late).finished()
  await expect(heading(page, B)).toBeVisible()
  await expect(page.getByText(A)).toHaveCount(0)
})

test('the same account stays as it was, including what is half written', async ({ page, server }) => {
  await signedIn(page, server)
  await open(page, 'business')
  await expect(heading(page, A)).toBeVisible()
  await open(page, 'requests')
  const search = page.getByRole('searchbox')
  await search.fill('مكيف')
  for (let i = 0; i < 2; i++) {
    const session = answered(page, 'session')
    await reconnect(page)
    await session
    await expect(search).toHaveValue('مكيف')
  }
  await expect(signInScreen(page)).toHaveCount(0)
})

test('an action from a screen whose account changed is applied to neither', async ({ page, server }) => {
  const name = await profileForm(page, server)
  await name.fill('اسم يخص النشاط الأول فقط')
  const names = async () =>
    Promise.all(['biz_a', 'biz_b'].map(async (id) => (await server.workspace(id)).business.name))
  const before = await names()
  await switchInAnotherTab(page, server)
  await page.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('تغيّر الحساب')
  // The second account's own screen comes up, with nothing typed for the first one.
  await expect(name).toHaveValue(B)
  expect(await names()).toEqual(before)
})

test('a late session answer for the previous account is never applied', async ({ page, server }) => {
  await signedIn(page, server)
  await open(page, 'business')
  const hold = gate()
  const held = gate()
  let first = true
  await page.route('**/partner/v1/session', async (route) => {
    if (!first) return route.continue()
    first = false
    const response = await route.fetch() // answered for the first account
    held.release()
    await hold.opened
    await route.fulfill({ response })
  })
  await reconnect(page)
  await held.opened
  await switchInAnotherTab(page, server)
  await reconnect(page)
  await expect(heading(page, B)).toBeVisible()
  const late = answered(page, 'session')
  hold.release()
  await (await late).finished()
  await expect(heading(page, B)).toBeVisible()
  await expect(page.getByText(A)).toHaveCount(0)
})

test('a changed role takes effect before anything else is shown', async ({ page, server }) => {
  const name = await profileForm(page, server)
  await name.fill('مسودة بدور المالك')
  await page.route('**/partner/v1/session', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), role: 'technician' } })
  })
  await reconnect(page)
  // A new role is a new screen: nothing entered under the old one stays.
  await expect(name).toHaveValue(A)
  // Reads of the session can still be in flight here; finish them before the server closes.
  await page.unrouteAll({ behavior: 'wait' })
})

test('the hidden screen still offers a way out', async ({ page, server }) => {
  await signedIn(page, server)
  await page.route('**/partner/v1/workspace', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }),
  )
  await reconnect(page)
  await press(page, 'تسجيل الخروج')
  await expect(signInScreen(page)).toBeVisible()
})
