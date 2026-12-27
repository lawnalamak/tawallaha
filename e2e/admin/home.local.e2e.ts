// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** The whole journey against the real server layer running locally: nothing is faked in the browser. */
import { expect, test, type Page } from './deps'
import { expectClosed } from './helpers'
import { signIn, sources } from './local'

const card = (page: Page, label: string) => page.locator('.kpi').filter({ has: page.getByText(label, { exact: true }) }).locator('strong')
const kpi = (page: Page, label: string) => page.locator('.kpi').filter({ has: page.getByText(label, { exact: true }) })
const why = (page: Page, label: string) => kpi(page, label).locator('.why')
const NOT_BUILT = 'التفاصيل غير مبنية على الخادم بعد'
const NO_PERMISSION = 'لا تملك صلاحية التفاصيل'
/** Every figure is a plain box: nothing to click, nowhere to go. */
async function expectNoCardLinks(page: Page) {
  await expect(page.locator('a.kpi')).toHaveCount(0)
  await expect(page.locator('.bars a[href]')).toHaveCount(0)
  for (const label of ['عدد الطلبات', 'عدد الشركاء', 'مستخدمون جدد', 'تكلفة اليوم']) await kpi(page, label).click()
  await page.locator('.column').last().click()
  await expect(page.locator('h1')).toHaveText('القيادة')
  expect(new URL(page.url()).hash).toMatch(/^#?\/?$/)
  await expect(page.getByText('السجل غير موجود')).toHaveCount(0)
}

test.afterEach(async ({ page }) => void (await sources(page, {})))

test('sign-in with both factors opens the overview with the figures of the connected sources', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await signIn(page, 'owner')
  await expect(card(page, 'الطلبات الحالية')).toHaveText('2')
  await expect(card(page, 'الطلبات المتعثرة')).toHaveText('1')
  await expect(card(page, 'عدد الشركاء')).toHaveText('5')
  await expect(card(page, 'الشركاء المتاحون')).toHaveText('2')
  await expect(card(page, 'عدد الطلبات')).toHaveText('3')
  await expect(card(page, 'مستخدمون جدد')).toHaveText('2')
  await expect(card(page, 'تكلفة اليوم')).toContainText('12.5')
  // Fake figures from a server are labelled, and alerts (not built yet) say so without closing the page.
  await expect(page.getByTestId('basis')).toContainText('تجريبية')
  await expect(page.getByTestId('alerts-unavailable')).toBeVisible()
  await expect(page.getByTestId('sources')).toHaveCount(0)
  await expect(page.locator('.content [role=alert]')).toHaveCount(0)
  await page.setViewportSize({ width: 412, height: 915 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})

/** What each role reads for one card per list: `null` is a link to the list, text is why there is none. */
const ROLES = [
  { account: 'numbers', cost: '12.5', requests: null, users: null, partners: null, finance: NOT_BUILT },
  { account: 'finance', cost: '12.5', requests: NO_PERMISSION, users: NO_PERMISSION, partners: NO_PERMISSION, finance: NOT_BUILT },
  { account: 'support', cost: null, requests: null, users: null, partners: NO_PERMISSION, finance: NO_PERMISSION },
]
for (const role of ROLES) {
  test(`${role.account} receives numbers only, and a card leads only to a list it can open`, async ({ page }) => {
    const response = page.waitForResponse((r) => r.url().includes('/api/admin/snapshot'))
    await signIn(page, role.account)
    const body = JSON.stringify(await (await response).json())
    for (const secret of ['PRIVATE-FIXTURE-TEXT', 'userId', '"id"', 'Riyadh', 'R-1', 'U-1', 'P-1']) expect(body).not.toContain(secret)
    await expect(card(page, 'عدد الطلبات')).toHaveText('3')
    await expect(card(page, 'عدد الشركاء')).toHaveText('5')
    await expect(card(page, 'مستخدمون جدد')).toHaveText('2')
    if (role.cost) await expect(card(page, 'تكلفة اليوم')).toContainText(role.cost)
    else {
      await expect(card(page, 'تكلفة اليوم')).toHaveText('لا تملك صلاحية')
      expect(body).not.toContain('12.5')
    }
    for (const [label, reason] of [['عدد الطلبات', role.requests], ['مستخدمون جدد', role.users], ['عدد الشركاء', role.partners], ['تكلفة اليوم', role.finance]]) {
      const link = page.locator('a.kpi').filter({ has: page.getByText(label, { exact: true }) })
      await expect(link).toHaveCount(reason ? 0 : 1)
      if (reason) await expect(why(page, label)).toHaveText(reason)
    }
    if (role.account === 'finance') await expectNoCardLinks(page)
  })
}

test('a card without a connected source says so and is not a link', async ({ page }) => {
  await sources(page, { partners: 'absent' })
  await signIn(page, 'unlinked')
  await expect(card(page, 'عدد الشركاء')).toHaveText('المصدر غير مربوط')
  await expect(why(page, 'عدد الشركاء')).toHaveText('التفاصيل غير متاحة: المصدر غير مربوط')
  await expect(page.locator('a.kpi').filter({ has: page.getByText('عدد الشركاء', { exact: true }) })).toHaveCount(0)
})

test('each period shows the numbers the server counted for it', async ({ page }) => {
  await signIn(page, 'periods')
  await expect(card(page, 'عدد الطلبات')).toHaveText('3')
  await page.locator('.chip', { hasText: 'أمس' }).click()
  await expect(card(page, 'عدد الطلبات')).toHaveText('0')
  await expect(card(page, 'تكلفة الفترة')).toContainText('0')
  // The right-now figures do not move with the period.
  await expect(card(page, 'الطلبات الحالية')).toHaveText('2')
  await page.locator('.chip', { hasText: 'الأسبوع' }).click()
  await expect(card(page, 'عدد الطلبات')).toHaveText('3')
  await page.locator('.chip', { hasText: 'فترة مخصصة' }).click()
  await expect(card(page, 'عدد الطلبات')).toHaveText('3')
  await page.getByLabel('من', { exact: true }).fill('2020-01-01')
  await page.getByLabel('إلى', { exact: true }).fill('2020-01-31')
  // A custom period longer than allowed or back to front is refused, not quietly replaced.
  await expect(card(page, 'عدد الطلبات')).toHaveText('0')
  await page.getByLabel('من', { exact: true }).fill('2020-02-10')
  await expect(page.locator('.content [role=alert]')).toContainText('المدخلات')
  await expect(page.locator('.kpi')).toHaveCount(0)
})

test('an account without the overview permission is refused the whole page', async ({ page }) => {
  await signIn(page, 'noboard')
  await expect(page.locator('.content [role=alert]')).toContainText('لا تملك صلاحية')
  await expect(page.locator('.kpi')).toHaveCount(0)
})

test('no data, an unreachable source and no source are three different things, and none is shown as zero', async ({ page }) => {
  await sources(page, { requests: 'broken', partners: 'empty', costs: 'absent' })
  await signIn(page, 'states')
  await expect(card(page, 'عدد الطلبات')).toHaveText('المصدر غير متاح')
  await expect(card(page, 'الطلبات الحالية')).toHaveText('المصدر غير متاح')
  await expect(card(page, 'عدد الشركاء')).toHaveText('لا توجد بيانات')
  await expect(card(page, 'تكلفة اليوم')).toHaveText('المصدر غير مربوط')
  // A healthy source next to them still shows its figure.
  await expect(card(page, 'مستخدمون جدد')).toHaveText('2')
  const notice = page.getByTestId('sources')
  await expect(notice).toContainText('الطلبات: المصدر غير متاح')
  await expect(notice).toContainText('التكاليف: المصدر غير مربوط')
  await expect(page.getByText('fixture failure')).toHaveCount(0)
})

for (const [account, how] of [['idle', 'idle'], ['ended', 'absolute']]) {
  test(`when the session ends (${how}), the overview closes and its figures leave the page`, async ({ page }) => {
    await signIn(page, account)
    await expect(card(page, 'عدد الشركاء')).toHaveText('5')
    await page.request.post('/__test__/expire', { data: { account, how } })
    // The console re-checks the session every 15 seconds.
    await expect(page.getByTestId('login')).toBeVisible({ timeout: 25_000 })
    await expectClosed(page)
    await expect(page.locator('.kpi')).toHaveCount(0)
    await page.reload()
    await expect(page.getByTestId('login')).toBeVisible()
    expect((await page.request.get('/api/admin/snapshot', { headers: { 'x-admin-request': '1' } })).status()).toBe(401)
  })
}
