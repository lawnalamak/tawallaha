/**
 * TA-16: getting back to the request a person was heading for, after signing in by email or phone,
 * without ever crossing accounts or tabs. Server build; mail, records and WhatsApp are stand-ins.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { PHONE_A } from '../../server/partner/testing'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, useEmail } from './helpers'

const A = 'owner@demo.example'
const B = 'owner-b@demo.example'
const MINE = 'req_biz_a_0'
const OTHER = 'req_biz_a_1'

const test = base.extend<{ api: ApiServer; guard: void }>({
  api: async ({}, use) => {
    const api = await apiServer({ phone: true })
    await use(api)
    await api.close()
  },
  guard: [
    async ({ page, context, api }, use) => {
      const outside: string[] = []
      const crashes: string[] = []
      await context.route(
        (url) => !url.href.startsWith(api.url),
        (route) => (outside.push(route.request().url()), route.abort()),
      )
      context.on('weberror', (e) => crashes.push(e.error().message))
      await use()
      expect(crashes).toEqual([])
      expect(outside).toEqual([])
      await noSideScroll(page)
    },
    { auto: true },
  ],
})

const title = (api: ApiServer, id: string) =>
  api.registry.records.find((r) => r.view.id === id)!.view.title
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const notYours = (page: Page) => page.getByRole('heading', { name: 'هذا الطلب غير متاح لهذا الحساب' })
/** What a tab does when its connection returns: read the session again. */
const wake = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
const open = (page: Page, api: ApiServer, hash: string) => page.goto(`${api.url}/${hash}`)

/** Signs in by email from the screen the tab is on. */
async function byEmail(page: Page, api: ApiServer, email: string) {
  const before = api.mailer.sent.filter((m) => m.to === email).length
  await useEmail(page)
  await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
  await press(page, 'أرسل رمز التحقق')
  await expect.poll(() => api.mailer.sent.filter((m) => m.to === email).length).toBe(before + 1)
  await page.getByLabel('رمز التحقق').fill(api.mailer.sent.filter((m) => m.to === email).at(-1)!.code)
  await press(page, 'تأكيد الرمز')
}

async function onRequest(page: Page, api: ApiServer, id: string) {
  await expect(page).toHaveURL(`${api.url}/#/requests/${id}`)
  await expect(heading(page, title(api, id))).toBeVisible()
}

test('by email: the visitor lands on the request it was heading for', async ({ page, api }) => {
  await open(page, api, `#/requests/${MINE}`)
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)
})

test('by phone: the tab that WhatsApp opens lands on it too', async ({ page, context, api }) => {
  await open(page, api, `#/requests/${MINE}`)
  await page.getByLabel('رقم الجوال').fill(PHONE_A)
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByRole('link', { name: 'افتح واتساب' })).toBeVisible()
  const proof = api.wa.prove(api.wa.started.at(-1)!.state, PHONE_A)

  const fromWhatsApp = await context.newPage()
  await fromWhatsApp.goto(`${api.url}/partner/v1/phone/return?proof=${proof}`)
  await onRequest(fromWhatsApp, api, MINE)
  // The tab that started goes there as well once it sees the session.
  await wake(page)
  await onRequest(page, api, MINE)
})

test('another account’s request shows nothing of it, and switching accounts reaches it', async ({
  page,
  api,
}) => {
  const hidden = title(api, MINE)
  await open(page, api, `#/requests/${MINE}`)
  await byEmail(page, api, B)
  await expect(notYours(page)).toBeVisible()
  await expect(page.getByText(hidden)).toHaveCount(0)

  await press(page, 'ادخل بحساب آخر')
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)
})

test('a session that ends on a request: the same account returns to it', async ({ page, api }) => {
  await open(page, api, `#/requests/${MINE}`)
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)

  api.clock.ahead += 13 * 3_600_000
  await wake(page)
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  await expect(page.getByText(title(api, MINE))).toHaveCount(0)
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)
})

test('a session that ends on a request: another account does not inherit it', async ({ page, api }) => {
  await open(page, api, `#/requests/${MINE}`)
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)

  api.clock.ahead += 13 * 3_600_000
  await wake(page)
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  await byEmail(page, api, B)
  await expect(heading(page, 'الرئيسية')).toBeVisible()
  await expect(page.getByText(title(api, MINE))).toHaveCount(0)
})

test('two signed-out tabs each return to their own request', async ({ page, context, api }) => {
  const second = await context.newPage()
  await open(page, api, `#/requests/${MINE}`)
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  await open(second, api, `#/requests/${OTHER}`)
  await expect(second.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()

  await byEmail(page, api, A)
  await onRequest(page, api, MINE)
  await wake(second)
  await onRequest(second, api, OTHER)
})

test('another tab changes the account: the first shows none of the request', async ({
  page,
  context,
  api,
}) => {
  const hidden = title(api, MINE)
  await open(page, api, `#/requests/${MINE}`)
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)

  const second = await context.newPage()
  await open(second, api, '#/business/settings')
  await second.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).click()
  await byEmail(second, api, B)
  await expect(heading(second, 'الرئيسية')).toBeVisible()

  await wake(page)
  await expect(notYours(page)).toBeVisible()
  await expect(page.getByText(hidden)).toHaveCount(0)
  // The way back is to sign in as the account it belongs to.
  await press(page, 'ادخل بحساب آخر')
  await byEmail(page, api, A)
  await onRequest(page, api, MINE)
})

test('nothing in the address or in storage sends the person out of the portal', async ({
  page,
  api,
}) => {
  await open(page, api, '#/login?next=https://evil.example&redirect=//evil.example')
  await page.evaluate(() => {
    const record = JSON.stringify({ path: '//evil.example/x', at: Date.now() })
    sessionStorage.setItem('tawallaha.next', record)
    localStorage.setItem('tawallaha.next', record)
  })
  await byEmail(page, api, A)
  await expect(heading(page, 'الرئيسية')).toBeVisible()
  expect(new URL(page.url()).origin).toBe(api.url)
})
