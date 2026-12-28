/** A server build with a stand-in switchboard, and a partner registered by email on it. */
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, useEmail } from './helpers'

const EMAIL = 'new@demo.example'

export const test = base.extend<{ api: ApiServer; guard: void }>({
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

export const open = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash)

/** Registers by email alone and returns the partner's registry id. */
export async function register(page: Page, api: ApiServer) {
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
