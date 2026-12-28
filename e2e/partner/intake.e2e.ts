/**
 * TA-16: an email partner is told whether receiving is off, the switchboard cannot be reached, or
 * there simply are no requests, and can try again. The switchboard is a stand-in.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, useEmail } from './helpers'

const EMAIL = 'new@demo.example'
type Fixtures = { connected: boolean; api: ApiServer; guard: void }

const test = base.extend<Fixtures>({
  connected: [true, { option: true }],
  api: async ({ connected }, use) => {
    const api = await apiServer({ connected })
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
      // Nothing about WhatsApp invitations is ever asked for or offered.
      expect(api.registry.applyCalls).toBe(0)
      await noSideScroll(page)
    },
    { auto: true },
  ],
})

const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash)
const off = (page: Page) => page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })
const down = (page: Page) => page.getByRole('heading', { name: 'السنترال غير متصل' })
const empty = (page: Page) => page.getByText('لا توجد طلبات هنا.')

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
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('طباعة')
  await page.getByRole('checkbox').check()
  await press(page, 'أنشئ الحساب')
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  return api.partners.partners.get(EMAIL)!.id
}

test.describe('with no switchboard connected', () => {
  test.use({ connected: false })

  test('receiving is shown as off, not as an empty list', async ({ page, api }) => {
    await register(page, api)
    await expect(off(page)).toBeVisible()
    await expect(page.locator('.ledger')).toHaveCount(0)
    await go(page, '#/requests')
    await expect(off(page)).toBeVisible()
    await expect(empty(page)).toHaveCount(0)
    await press(page, 'تحقق من جديد')
    await expect(off(page)).toBeVisible()
    expect(api.board.asked).toEqual([])
  })
})

test('connected with nothing linked is empty, and can be refreshed', async ({ page, api }) => {
  const partnerId = await register(page, api)
  await go(page, '#/requests')
  await expect(empty(page)).toBeVisible()
  await expect(off(page)).toHaveCount(0)
  await expect(down(page)).toHaveCount(0)

  api.board.link(partnerId, 'طباعة بطاقات')
  await press(page, 'حدّث')
  await expect(page.getByRole('link', { name: /طباعة بطاقات/ })).toBeVisible()
})

test('not activated yet, then activated: trying again shows the request', async ({ page, api }) => {
  api.board.inactive = true
  const partnerId = await register(page, api)
  api.board.link(partnerId, 'طباعة بطاقات')
  await go(page, '#/requests')
  await expect(off(page)).toBeVisible()
  await expect(page.getByText('السنترال لم يفعّل')).toBeVisible()
  await go(page, '#/')
  await expect(off(page)).toBeVisible()
  // Nothing may promise requests while receiving is off.
  await expect(page.getByText('تظهر هنا الطلبات المربوطة')).toHaveCount(0)
  await go(page, '#/requests')
  // The list page itself has to be up, not the panel still on the way out.
  await expect(page.getByRole('heading', { level: 1, name: 'الطلبات' })).toBeVisible()
  await expect(off(page)).toBeVisible()

  api.board.inactive = false
  await press(page, 'تحقق من جديد')
  await expect(page.getByRole('link', { name: /طباعة بطاقات/ })).toBeVisible()
  await expect(off(page)).toHaveCount(0)
})

test('an unreachable switchboard says so everywhere, and trying again recovers', async ({
  page,
  api,
}) => {
  const partnerId = await register(page, api)
  const id = api.board.link(partnerId, 'طباعة بطاقات')
  api.board.down = true
  for (const hash of ['#/requests', `#/requests/${id}`, '#/']) {
    await go(page, hash)
    await expect(down(page)).toBeVisible()
    await expect(empty(page)).toHaveCount(0)
    await expect(off(page)).toHaveCount(0)
  }
  await go(page, '#/requests')
  await expect(page.getByRole('heading', { level: 1, name: 'الطلبات' })).toBeVisible()
  await expect(down(page)).toBeVisible()
  api.board.down = false
  await press(page, 'أعد المحاولة')
  await expect(page.getByRole('link', { name: /طباعة بطاقات/ })).toBeVisible()
})
