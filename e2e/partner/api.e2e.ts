/**
 * TA-PARTNER-06: the server build against the server layer itself, with a memory store and a fake
 * mailer. Email sign-in, the request list, sending an offer, and what the server refuses on a write.
 */
import { expect, test as base, type Page, type Route } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press, sendOffer, useEmail } from './helpers'

const A = 'owner@demo.example'
const B = 'owner-b@demo.example'
const NEW_A = 'req_biz_a_0'
const NEW_B = 'req_biz_b_0'

const test = base.extend<{ api: ApiServer; guard: void }>({
  api: async ({}, use) => {
    const api = await apiServer()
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

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })

/** Types the address and the code the fake mailer received. */
async function emailSignIn(page: Page, api: ApiServer, email: string) {
  await page.goto(api.url)
  await useEmail(page)
  await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
  await press(page, 'أرسل رمز التحقق')
  await expect.poll(() => api.mailer.sent.filter((m) => m.to === email).length).toBeGreaterThan(0)
  await page.getByLabel('رمز التحقق').fill(api.mailer.sent.filter((m) => m.to === email).at(-1)!.code)
  await press(page, 'تأكيد الرمز')
  await expect(heading(page, 'الرئيسية')).toBeVisible()
}

async function openRequest(page: Page, id: string) {
  await page.evaluate((hash) => void (location.hash = hash), `#/requests/${id}`)
}

/** Fills an offer up to the final button, which is left unpressed. */
async function reviewOffer(page: Page) {
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill('200')
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })).toBeVisible()
}

/** Runs `meanwhile` after the portal has checked the session and before its write leaves. */
async function beforeTheWrite(page: Page, meanwhile: (route: Route) => Promise<void>) {
  let done = false
  await page.route(/\/commands(\?|$)/, async (route) => {
    const offer = route.request().postData()?.includes('send_offer')
    if (!offer || done) return route.continue()
    done = true
    await meanwhile(route)
  })
}

test('phone sign-in stays, and email sign-in opens the list and sends one offer', async ({
  page,
  api,
}) => {
  await page.goto(api.url)
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  await emailSignIn(page, api, A)
  await page.evaluate(() => void (location.hash = '#/requests'))
  await expect(page.getByText('تنظيف مكيفين سبليت').first()).toBeVisible()
  await openRequest(page, NEW_A)
  await sendOffer(page, '200')
  expect(api.offers(NEW_A)).toBe(1)
  await page.reload()
  await expect(page.locator('#next-step')).toBeVisible()
  expect(api.offers(NEW_A)).toBe(1)
})

test('an answer lost after saving: sending again stores no second offer', async ({ page, api }) => {
  await emailSignIn(page, api, A)
  await openRequest(page, NEW_A)
  await reviewOffer(page)
  await beforeTheWrite(page, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await press(page, 'أرسل العرض')
  await press(page, 'أعد إرسال العرض نفسه')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  expect(api.writes.filter((w) => w.path.endsWith('/commands') && w.status === 200).length).toBe(3)
  expect(api.offers(NEW_A)).toBe(1)
})

test('another tab signs in between the check and the send: nothing is stored', async ({ page, api }) => {
  await emailSignIn(page, api, A)
  await openRequest(page, NEW_A)
  await reviewOffer(page)
  await beforeTheWrite(page, async (route) => {
    const tab = await page.context().newPage()
    await tab.goto(api.url)
    await press(tab, 'تسجيل الخروج')
    await emailSignIn(tab, api, B)
    await tab.close()
    await route.continue()
  })
  await press(page, 'أرسل العرض')
  await expect
    .poll(() => api.writes.filter((w) => w.path.endsWith(`${NEW_A}/commands`)).at(-1)?.status)
    .toBe(409)
  expect(api.offers(NEW_A)).toBe(0)
  expect(api.offers(NEW_B)).toBe(0)
  // The person is told, and the screen follows the new account holding nothing of the old one.
  await expect(page.getByRole('status')).toContainText('تغيّر الحساب في هذا المتصفح')
  await expect(page.getByText('هذا الطلب غير متاح لهذا الحساب')).toBeVisible()
  await expect(page.getByText('برودة الدار')).toHaveCount(0)
  // Narrow screens have no side bar to show the name in; it is there all the same.
  await expect(page.getByText('مطبعة المسار').first()).toBeAttached()
})

test('membership revoked between the check and the send: 401 and the content is hidden', async ({
  page,
  api,
}) => {
  await emailSignIn(page, api, A)
  await openRequest(page, NEW_A)
  await reviewOffer(page)
  await beforeTheWrite(page, async (route) => {
    api.store.data().businesses.biz_a.employees.find((e) => e.id === 'biz_a_e1')!.state = 'disabled'
    await route.continue()
  })
  await press(page, 'أرسل العرض')
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  expect(api.offers(NEW_A)).toBe(0)
  await expect(page.getByText('برودة الدار')).toHaveCount(0)
})

test("one partner never sees another's request", async ({ page, api }) => {
  await emailSignIn(page, api, B)
  await page.evaluate(() => void (location.hash = '#/requests'))
  await expect(page.getByText('تيشيرتات لفعالية').first()).toBeVisible()
  await expect(page.getByText('تنظيف مكيفين سبليت')).toHaveCount(0)
  await openRequest(page, NEW_A)
  await expect(page.getByText('هذا الطلب غير متاح لهذا الحساب')).toBeVisible()
  await expect(page.getByText('تنظيف مكيفين سبليت')).toHaveCount(0)
})

test('a request record that cannot be reached shows an error, never zero counts', async ({
  page,
  api,
}) => {
  api.registry.down = true
  await emailSignIn(page, api, A)
  const failure = page.getByRole('alert').filter({ hasText: 'الخدمة غير متوفرة حاليًا' })
  await expect(failure).toBeVisible()
  await expect(page.locator('.ledger')).toHaveCount(0)
  await expect(page.locator('#needs')).toHaveCount(0)
  await page.evaluate(() => void (location.hash = '#/requests'))
  await expect(failure).toBeVisible()
  await expect(page.getByText('تنظيف مكيفين سبليت')).toHaveCount(0)
  api.registry.down = false
  await press(page, 'أعد المحاولة')
  await expect(page.getByText('تنظيف مكيفين سبليت').first()).toBeVisible()
  await expect(failure).toHaveCount(0)
})

test('a new partner registers by email alone, signs out and signs in again', async ({ page, api }) => {
  const email = 'new@demo.example'
  const notice = page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })
  /** Waits for the nth message: an earlier code must not be typed in its place. */
  const code = async (nth: number) => {
    const mails = () => api.mailer.sent.filter((m) => m.to === email)
    await expect.poll(() => mails().length).toBe(nth)
    await page.getByLabel('رمز التحقق').fill(mails()[nth - 1].code)
    await press(page, 'تأكيد الرمز')
  }
  const ask = async () => {
    await useEmail(page)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await press(page, 'أرسل رمز التحقق')
  }

  await page.goto(api.url)
  await ask()
  await code(1)
  await expect(page.getByRole('heading', { name: 'أكمل تسجيل نشاطك' })).toBeVisible()
  await expect(page.getByLabel('الجوال')).toHaveCount(0)
  // The proof lives in a cookie and the step in the tab: both survive a reload.
  await page.reload()
  await page.getByLabel('اسم النشاط').fill('ورشة البريد')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('نجارة')
  await page.getByRole('checkbox').check()
  await press(page, 'أنشئ الحساب')
  await expect(heading(page, 'الرئيسية')).toBeVisible()
  await expect(notice).toBeVisible()
  await expect(page.getByRole('button', { name: 'أوافق وابدأ الاستقبال' })).toHaveCount(0)
  await page.evaluate(() => void (location.hash = '#/requests'))
  await expect(notice).toBeVisible()
  expect(api.partners.partners.size).toBe(1)

  await page.evaluate(() => void (location.hash = '#/business/settings'))
  await page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).click()
  api.clock.ahead += 61_000
  await ask()
  await code(2)
  await expect(heading(page, 'الرئيسية').or(heading(page, 'الإعدادات'))).toBeVisible()
  await expect(page.getByRole('heading', { name: 'أكمل تسجيل نشاطك' })).toHaveCount(0)
  expect(api.partners.partners.size).toBe(1)
  expect(api.partners.registerCalls).toBe(1)
})
