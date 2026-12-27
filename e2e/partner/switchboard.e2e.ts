/**
 * TA-13: a partner who registered by email, with no number, in the server build. The switchboard is
 * a stand-in; none exists.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, sendOffer, useEmail } from './helpers'

const EMAIL = 'new@demo.example'

const test = base.extend<{ api: ApiServer; guard: void }>({
  api: async ({}, use) => {
    const api = await apiServer({ connected: true })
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

const open = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash)

/** Registers by email alone and returns the partner's registry id. */
async function register(page: Page, api: ApiServer) {
  await page.goto(api.url)
  await useEmail(page)
  await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(EMAIL)
  await press(page, 'أرسل رمز التحقق')
  await expect.poll(() => api.mailer.sent.length).toBe(1)
  await page.getByLabel('رمز التحقق').fill(api.mailer.sent[0].code)
  await press(page, 'تأكيد الرمز')
  await page.getByLabel('اسم النشاط').fill('ورشة البريد')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('تكييف')
  await page.getByRole('checkbox').check()
  await press(page, 'أنشئ الحساب')
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  return api.partners.partners.get(EMAIL)!.id
}

const DIRECT = 'تظهر هنا الطلبات المربوطة بحسابك، دون رقم العميل.'

test('an email partner opens a linked request, sends one offer and takes it back', async ({
  page,
  api,
}) => {
  const partnerId = await register(page, api)
  await expect(page.getByText(DIRECT)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })).toHaveCount(0)
  await open(page, '#/requests')
  await expect(page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })).toHaveCount(0)

  const id = api.board.link(partnerId)
  await open(page, `#/requests/${id}`)
  await sendOffer(page, '200')
  expect(api.board.offerOf(id)).toMatchObject({ price: 200, withdrawn: false })
  await expect(page.locator('a[href^="https://wa.me/"]')).toHaveCount(0)

  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا', exact: true })).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ withdrawn: true })
  expect(api.board.writes).toBe(2)
})

test('a request cancelled while its offer is on screen takes nothing', async ({ page, api }) => {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill('200')
  await press(page, 'راجع قبل الإرسال')
  api.board.beforeApply = api.board.cancel
  await press(page, 'أرسل العرض')
  await expect(page.locator('.toast').filter({ hasText: 'أُلغي الطلب' })).toBeVisible()
  expect(api.board.writes).toBe(0)
  expect(api.board.offerOf(id)).toBeNull()
})
