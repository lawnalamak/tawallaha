import { expect, test as base, type Page } from '@playwright/test'

/** Every test fails on any page or console error, and on horizontal scrolling at the end. */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      await use()
      expect(errors).toEqual([])
      await noSideScroll(page)
    },
    { auto: true },
  ],
})

export async function noSideScroll(page: Page) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, `horizontal overflow at ${page.url()}`).toBeLessThanOrEqual(1)
}

export async function signIn(page: Page, business = 'برودة الدار', role = 'مالك') {
  await page.goto('/')
  const account = page
    .locator('.stack.tight')
    .filter({ has: page.getByRole('heading', { name: business, exact: true }) })
    .last()
  await account.getByRole('button', { name: role, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
}

/** Play the customer's side from the preview toolbar. */
export async function customer(page: Page, event: string) {
  await page.getByRole('button', { name: 'أدوات المحاكاة' }).click()
  const dialog = page.getByRole('dialog', { name: 'أدوات المحاكاة' })
  await dialog.getByRole('button', { name: event, exact: true }).click()
  await expect(dialog).toBeHidden()
}

export const press = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click()

export async function newRequest(page: Page) {
  await customer(page, 'أوصل فرصة جديدة')
  await expect(page.locator('#next-step')).toHaveText('أرسل عرضك قبل انتهاء المهلة')
}

export async function sendOffer(page: Page, price: string, open = 'أرسل عرضًا') {
  await press(page, open)
  await page.getByLabel('السعر', { exact: true }).fill(price)
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })).toBeVisible()
  await press(page, 'أرسل العرض')
  await expect(page.locator('#next-step')).toBeVisible()
}

/** The phone form has an email box too, so wait for the email path before typing. */
export async function useEmail(page: Page) {
  await page.getByRole('link', { name: 'البريد الإلكتروني', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ادخل ببريدك' })).toBeVisible()
}
