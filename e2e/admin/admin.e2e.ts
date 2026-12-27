// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page } from './deps'
import { expectClosed, signIn } from './helpers'

const errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/')
  await signIn(page)
})
test.afterEach(() => expect(errors).toEqual([]))

const nav = (page: Page) => page.getByRole('navigation', { name: 'الأقسام' })
const signInAs = async (page: Page, email: string) => {
  await page.getByRole('button', { name: 'خروج' }).click()
  await signIn(page, email)
}

test('every section opens, with the demo banner and no errors @mobile', async ({ page }) => {
  for (const path of ['', 'requests', 'urgent', 'users', 'partners', 'coverage', 'ai', 'comms', 'finance', 'support', 'staff', 'system']) {
    await page.goto(`/#/${path}`)
    await expect(page.locator('h1')).not.toHaveText('غير موجود')
    await expect(page.locator('.demo-banner')).toContainText('بيانات تجريبية')
    await expect(page.locator('.content .empty', { hasText: 'جارٍ التحميل' })).toHaveCount(0)
    await expect(page.locator('.content [role=alert]')).toHaveCount(0)
    // Wide tables must scroll inside their own box, never the whole page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(1)
  }
})

test('the approved logo is shown once, sharp and uncropped @mobile', async ({ page }) => {
  const logo = page.locator('img.logo:visible')
  await expect(logo).toHaveCount(1)
  const size = await logo.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight, el.clientWidth, el.clientHeight])
  expect(size.slice(0, 2)).toEqual([1254, 1254])
  expect(size[2]).toBe(size[3])
  expect(size[2]).toBeGreaterThanOrEqual(40)
})

test('a dashboard figure opens exactly the records behind it', async ({ page }) => {
  await page.goto('/#/?range=week')
  const card = page.locator('a.kpi', { hasText: 'الملغاة' })
  const shown = (await card.locator('strong').innerText()).replace(/\D/g, '')
  await card.click()
  await expect(page.getByTestId('total')).toContainText('سجل')
  expect((await page.getByTestId('total').innerText()).replace(/\D/g, '')).toBe(shown)
})

test('search, filter, paging and saved views over thousands of requests', async ({ page }) => {
  await page.goto('/#/requests')
  const total = page.getByTestId('total')
  await expect(total).toHaveText(/5,000/)
  await page.getByRole('button', { name: 'التالي' }).click()
  await expect(page).toHaveURL(/page=2/)
  await page.getByLabel('الحالة', { exact: true }).selectOption('stuck')
  await expect(page).not.toHaveURL(/page=2/)
  await expect(total).not.toHaveText(/5,000/)
  await page.getByRole('button', { name: 'حفظ العرض' }).click()
  await page.getByRole('button', { name: 'مسح' }).click()
  await page.locator('.toolbar a.chip').first().click()
  await expect(page).toHaveURL(/status=stuck/)
  await page.getByLabel('بحث في القائمة').fill('R-10042')
  await page.goto('/#/search?q=R-10042')
  await expect(page.getByRole('link', { name: 'R-10042' })).toBeVisible()
})

test('retry and intervention require a reason and are audited', async ({ page }) => {
  await page.goto('/#/urgent')
  await page.locator('tbody tr a').first().click()
  await page.getByRole('button', { name: 'تدخل يدوي' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'تأكيد' })).toBeDisabled()
  await dialog.getByRole('textbox').fill('متابعة مع العميل')
  await dialog.getByRole('button', { name: 'تأكيد' }).dblclick()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.timeline')).toContainText('متابعة مع العميل')
  await expect(page.locator('.timeline li', { hasText: 'request.takeover' })).toHaveCount(1)
})

test('roles see only their sections and direct links are refused', async ({ page }) => {
  await signInAs(page, 'staff8@example.test')
  await expect(nav(page).getByRole('link', { name: 'المالية' })).toBeVisible()
  await expect(nav(page).getByRole('link', { name: 'الأفراد' })).toHaveCount(0)
  await page.goto('/#/users')
  await expect(page.locator('.content [role=alert]')).toContainText('لا تملك صلاحية')
  await expect(page.locator('tbody tr')).toHaveCount(0)
  for (const path of ['ai', 'staff', 'comms']) {
    await page.goto(`/#/${path}`)
    await expect(page.locator('.content [role=alert]').first()).toContainText('لا تملك صلاحية')
  }
})

test('contact reveal is masked until a reason is given, and hidden from other roles', async ({ page }) => {
  await page.goto('/#/users/U-1000')
  await page.getByLabel('سبب كشف البيانات').fill('طلب العميل')
  await page.getByRole('button', { name: 'كشف الاسم والهاتف' }).click()
  await expect(page.getByText('+966510000000')).toBeVisible()
  await signInAs(page, 'staff9@example.test')
  await page.goto('/#/users/U-1000')
  await expect(page.locator('h1')).toHaveText('الأفراد')
  await expect(page.getByRole('button', { name: 'كشف الاسم والهاتف' })).toHaveCount(0)
  await expect(page.getByText('+966510000000')).toHaveCount(0)
})

test('a disconnection hides the data at once and restores it only after a fresh check @mobile', async ({ page }) => {
  await page.goto('/#/urgent')
  await page.locator('tbody tr a').first().click()
  await expect(page.locator('.timeline')).toBeVisible()
  await page.getByLabel('محاكاة انقطاع').check()
  await expect(page.getByTestId('unverified')).toBeVisible()
  await expectClosed(page)
  await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
  await expectClosed(page)
  await page.getByLabel('محاكاة انقطاع').uncheck()
  await expect(page.locator('.timeline')).toBeVisible()
  await expect(page.getByTestId('unverified')).toHaveCount(0)
})

test('a real network drop hides the data and recovery reloads it', async ({ page, context }) => {
  await expect(page.locator('.kpi').first()).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByTestId('unverified')).toBeVisible()
  await expectClosed(page)
  await context.setOffline(false)
  await expect(page.locator('.kpi').first()).toBeVisible()
  // Failed downloads while offline are the point of this test, not a defect.
  errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('ERR_INTERNET_DISCONNECTED')))
})

test('a card whose list the role may not open is not a link, and says why', async ({ page }) => {
  await signInAs(page, 'staff8@example.test')
  const card = page.locator('.kpi', { hasText: 'عدد الطلبات' })
  await expect(card.locator('.why')).toHaveText('لا تملك صلاحية التفاصيل')
  await expect(page.locator('a.kpi', { hasText: 'عدد الطلبات' })).toHaveCount(0)
  await card.click()
  await expect(page.locator('h1')).toHaveText('القيادة')
  // The list this role may open stays one click away.
  await expect(page.locator('a.kpi', { hasText: 'تكلفة الفترة' })).toHaveCount(1)
})

test('language and theme switch', async ({ page }) => {
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.getByRole('button', { name: 'Toggle theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('the page names an icon that the build serves @mobile', async ({ page }) => {
  await page.route('**/api/admin/**', (route) => route.fulfill({ status: 401, json: { error: 'unauthenticated' } }))
  await page.goto('/')
  const href = await page.locator('link[rel="icon"]').evaluate((link: HTMLLinkElement) => link.href)
  expect(new URL(href).origin).toBe(new URL(page.url()).origin)
  const icon = await page.request.get(href)
  expect(icon.status()).toBe(200)
  expect(icon.headers()['content-type']).toBe('image/webp')
})
