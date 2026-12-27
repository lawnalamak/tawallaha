// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page } from './deps'
import { expectClosed, signIn } from './helpers'
import { account, appCode, persisted, scan } from './qr'

const EMAIL = 'new.person@example.test'
const PASSWORD = 'fake-invite-password'

const fill = async (page: Page, token: string) => {
  await page.getByLabel('رمز الدعوة').fill(token)
  await page.getByLabel('كلمة مرور جديدة').fill(PASSWORD)
  await page.getByLabel('تأكيد كلمة المرور').fill(PASSWORD)
  await page.getByRole('button', { name: 'متابعة' }).click()
}
/** The owner invites a fake employee, who then reaches the QR step. */
async function reachQr(page: Page) {
  await page.goto('/')
  await signIn(page)
  await page.goto('/#/staff')
  await page.getByRole('button', { name: 'دعوة موظف' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('الاسم | البريد | الدور').fill(`موظف مدعو | ${EMAIL} | viewer`)
  await dialog.getByLabel('السبب').fill('دعوة موظف للاختبار')
  await dialog.locator('button.primary').click()
  await expect(page.getByRole('row').filter({ hasText: EMAIL })).toContainText('دعوة معلقة')
  await page.getByRole('button', { name: 'خروج' }).click()
  await page.getByRole('button', { name: 'تفعيل الحساب لأول مرة' }).click()
  await page.getByLabel('دعوة تجريبية').selectOption({ label: EMAIL })
  const token = await page.getByLabel('رمز الدعوة').inputValue()
  await fill(page, token)
  await expect(page.getByTestId('qr')).toBeVisible()
  return token
}
const manualKey = async (page: Page) => {
  await page.getByRole('button', { name: 'تعذر المسح؟ أدخل المفتاح يدويًا' }).click()
  return (await page.getByTestId('totp-secret').innerText()).replace(/\s/g, '')
}
const gone = async (page: Page, secret: string) => {
  await expect(page.getByTestId('qr')).toHaveCount(0)
  await expect(page.getByTestId('totp-secret')).toHaveCount(0)
  const html = await page.content()
  expect(html).not.toContain(secret)
  expect(html).not.toContain(secret.match(/.{1,4}/g)!.join(' '))
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

test('the QR code reads back as this account, with the same key offered for typing @mobile', async ({ page }) => {
  await reachQr(page)
  await expect(page.getByTestId('totp-secret')).toHaveCount(0)
  const read = account(await scan(page))
  expect(read).toMatchObject({ type: 'otpauth://totp', label: `Tawallaha Admin:${EMAIL}`, issuer: 'Tawallaha Admin', algorithm: 'SHA1', digits: '6', period: '30' })
  expect(read.secret).toMatch(/^[A-Z2-7]{32}$/)
  expect(await manualKey(page)).toBe(read.secret)
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

test('the QR code stays readable in the dark theme and on a narrow screen @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await reachQr(page)
  await page.getByRole('button', { name: 'تبديل الوضع' }).click()
  expect(account(await scan(page)).label).toBe(`Tawallaha Admin:${EMAIL}`)
  await manualKey(page)
  expect(await overflow(page)).toBeLessThanOrEqual(1)
})

test('a code computed from the scanned key activates; the invitation cannot be used again @mobile', async ({ page }) => {
  const token = await reachQr(page)
  const { secret } = account(await scan(page))
  await page.getByLabel('رمز التحقق').fill(appCode(secret!))
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  await gone(page, secret!)

  await page.getByRole('button', { name: 'تفعيل الحساب لأول مرة' }).click()
  await expect(page.getByLabel('رمز الدعوة')).toHaveValue('')
  await expect(page.getByLabel('دعوة تجريبية').locator('option')).toHaveCount(1)
  await fill(page, token)
  await expect(page.getByRole('alert')).toContainText('الدعوة غير صالحة')
  await expect(page.getByTestId('qr')).toHaveCount(0)
  await expectClosed(page)
})

test('the key is not sent, logged or stored @mobile', async ({ page }) => {
  const logged: string[] = []
  const requests: string[] = []
  page.on('console', (m) => logged.push(m.text()))
  page.on('pageerror', (e) => logged.push(e.message))
  page.on('request', (r) => requests.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`))
  await reachQr(page)
  const { secret } = account(await scan(page))
  await manualKey(page)
  const during = await persisted(page)
  await page.getByLabel('رمز التحقق').fill(appCode(secret!))
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  for (const text of [during, await persisted(page), logged.join('\n'), requests.join('\n')]) {
    expect(text).not.toContain(secret)
    expect(text).not.toContain('otpauth')
  }
  // The demo has no server: nothing but its own files was ever requested.
  for (const line of requests) expect(line.startsWith('http://127.0.0.1:4173/') || line.startsWith('data:')).toBe(true)
})

test('cancelling removes the key; starting again gives a new one @mobile', async ({ page }) => {
  const token = await reachQr(page)
  const { secret } = account(await scan(page))
  await manualKey(page)
  await page.getByRole('button', { name: 'إلغاء التفعيل' }).click()
  await gone(page, secret!)
  await page.getByRole('button', { name: 'تفعيل الحساب لأول مرة' }).click()
  await gone(page, secret!)
  await fill(page, token)
  expect(account(await scan(page)).secret).not.toBe(secret)
})

test('leaving the page removes the key @mobile', async ({ page }) => {
  await reachQr(page)
  const { secret } = account(await scan(page))
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await gone(page, secret!)
})

test('an expired step removes the key and its code no longer works @mobile', async ({ page }) => {
  await page.clock.install()
  const token = await reachQr(page)
  const { secret } = account(await scan(page))
  await manualKey(page)
  await page.clock.fastForward('05:01')
  await expect(page.getByRole('alert')).toContainText('انتهت صلاحية خطوة التفعيل')
  await gone(page, secret!)
  await fill(page, token)
  expect(account(await scan(page)).secret).not.toBe(secret)
})
