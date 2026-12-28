/**
 * TA-15: the phone tab in the server build, when the host has turned sign-in by phone on. The
 * WhatsApp side is a stand-in: its link is read, never opened.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, useEmail } from './helpers'

const PHONE = '966500000007'
const account = {
  name: 'ورشة الجوال',
  city: 'الرياض',
  service: 'تكييف',
  receiving: false,
  consentedAt: null,
}

const test = base.extend<{ api: ApiServer; guard: void }>({
  api: async ({}, use) => {
    const api = await apiServer({ phone: true })
    api.wa.accounts.set(PHONE, account)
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

const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'الرئيسية' })
const emailBox = (page: Page) => page.getByLabel('البريد الإلكتروني', { exact: false })
const path = (proof: string) => `/partner/v1/phone/return?proof=${proof}`

/** Asks for the sign-in; returns the path of the link the number's owner would be sent. */
async function ask(page: Page, api: ApiServer) {
  await page.goto(`${api.url}/#/login`)
  await expect(emailBox(page)).toHaveCount(0)
  await page.getByLabel('رقم الجوال').fill('0500000007')
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByRole('heading', { name: 'أكمل من واتساب' })).toBeVisible()
  const link = await page.getByRole('link', { name: 'افتح واتساب' }).getAttribute('href')
  expect(link).toMatch(/^https:\/\/wa\.me\//)
  return path(api.wa.prove(api.wa.started.at(-1)!.state, PHONE))
}

test('a partner signs in from the phone tab with its number alone', async ({ page, api }) => {
  const back = await ask(page, api)
  await page.goto(api.url + back)
  await expect(home(page)).toBeVisible()
  // Asked with the page's own cookies: whose session is this?
  const shown = await (await page.request.get(`${api.url}/partner/v1/workspace`)).json()
  expect([shown.business.name, shown.business.contacts.whatsapp]).toEqual([account.name, PHONE])
  expect(page.url()).not.toContain('proof')

  await page.goto(api.url + back)
  await expect(home(page)).toBeVisible()
})

test('another browser is told to use the one that asked, which still works', async ({
  page,
  browser,
  api,
}) => {
  const back = await ask(page, api)
  const elsewhere = await browser.newContext()
  const other = await elsewhere.newPage()
  await other.goto(api.url + back)
  await expect(other.getByRole('alert')).toContainText('من المتصفح الذي بدأت منه')
  await expect(home(other)).toHaveCount(0)
  await elsewhere.close()

  await page.goto(api.url + back)
  await expect(home(page)).toBeVisible()
})

test('a used link says so, and signing in by email is still there', async ({ page, api }) => {
  const back = await ask(page, api)
  await api.wa.claim({ state: api.wa.started[0].state, proof: back.slice(-64) })
  await page.goto(api.url + back)
  await expect(page.getByRole('alert')).toContainText('انتهى الرابط أو استُخدم')
  await useEmail(page)
  await expect(emailBox(page)).toBeVisible()
})

test('a number with no partner behind it is sent to register', async ({ page, api }) => {
  api.wa.accounts.clear()
  await page.goto(api.url + (await ask(page, api)))
  await expect(page.getByRole('alert')).toContainText('لا يوجد حساب شريك')
  await expect(page.getByRole('link', { name: 'تسجيل شريك جديد' })).toBeVisible()
})

test('when WhatsApp cannot be asked, the screen says so and offers no link', async ({ page, api }) => {
  api.wa.down = true
  await page.goto(`${api.url}/#/login`)
  await expect(emailBox(page)).toHaveCount(0)
  await page.getByLabel('رقم الجوال').fill('0500000007')
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByText('الخدمة غير متوفرة حاليًا')).toBeVisible()
  await expect(page.getByRole('link', { name: 'افتح واتساب' })).toHaveCount(0)
})

const closed = base.extend<{ api: ApiServer }>({
  api: async ({}, use) => {
    const api = await apiServer()
    await use(api)
    await api.close()
  },
})

closed('with sign-in by phone off, the phone tab is as it was', async ({ page, api }) => {
  await page.goto(`${api.url}/#/login`)
  await expect(emailBox(page)).toBeVisible()
  await expect(page.getByLabel('رقم الجوال')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'أكمل من واتساب' })).toHaveCount(0)
})
