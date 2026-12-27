// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test } from './deps'
import { expectClosed, PROTECTED, signIn } from './helpers'

const errors: string[] = []
test.beforeEach(({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
})
test.afterEach(() => expect(errors).toEqual([]))

test('opening any protected page directly without a session shows only the sign-in screen @mobile', async ({ page }) => {
  for (const path of PROTECTED) {
    await page.goto(`/#/${path}`)
    await page.reload()
    await expect(page.getByTestId('login'), path).toBeVisible()
    await expectClosed(page)
  }
})

test('stored preferences cannot stand in for a session', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['tw-admin:session', 'tw-admin:role', 'session', 'token']) localStorage.setItem(key, JSON.stringify('owner'))
  })
  await page.goto('/#/users')
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

test('two steps: the password alone opens nothing, then the code opens the requested page @mobile', async ({ page }) => {
  await page.goto('/#/urgent')
  await page.getByLabel('حساب تجريبي').selectOption('staff1@example.test')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await expect(page.getByLabel('رمز التحقق')).toBeVisible()
  await expectClosed(page)
  // Changing the address between the two steps does not help.
  await page.goto('/#/finance')
  await expectClosed(page)
  const code = await page.getByTestId('demo-code').innerText()
  await page.getByLabel('رمز التحقق').fill(code === '000000' ? '000001' : '000000')
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByRole('alert')).toContainText('رمز التحقق غير صحيح')
  await expectClosed(page)
  await page.getByLabel('رمز التحقق').fill(code)
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.locator('h1')).toHaveText('المالية')
})

test('wrong password and unknown account look the same, then lock', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('البريد الإلكتروني').fill('nobody@example.test')
  for (let i = 0; i < 5; i++) {
    await page.getByLabel('كلمة المرور', { exact: true }).fill(`wrong-${i}`)
    await page.getByRole('button', { name: 'متابعة' }).click()
    await expect(page.getByRole('alert')).toContainText(i < 4 ? 'البريد أو كلمة المرور غير صحيحة' : 'محاولات كثيرة')
  }
  await expectClosed(page)
})

test('sign-out closes the console, and the back button and reload do not reopen it @mobile', async ({ page }) => {
  await page.goto('/#/users')
  await signIn(page)
  await page.goto('/#/requests')
  await expect(page.locator('tbody tr').first()).toBeVisible()
  await page.getByRole('button', { name: 'خروج' }).click()
  await expect(page.getByRole('status')).toContainText('تم تسجيل الخروج')
  await expectClosed(page)
  await page.goBack()
  await expectClosed(page)
  await page.reload()
  await expectClosed(page)
  await expect(page.getByTestId('login')).toBeVisible()
})

test('revoking your own session returns you to sign-in', async ({ page }) => {
  await page.goto('/#/staff?tab=sessions')
  await signIn(page)
  await page.locator('tr', { hasText: 'Demo browser' }).getByRole('button', { name: 'إنهاء الجلسة' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('اختبار إلغاء الجلسة')
  await dialog.getByRole('button', { name: 'تأكيد' }).click()
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

for (const [name, wait, notice] of [['inactivity', '31:00', 'لعدم النشاط'], ['the session lifetime', '08:00:10', 'انتهت مدة الجلسة']] as const) {
  test(`the console locks after ${name}`, async ({ page }) => {
    await page.clock.install()
    await page.goto('/')
    await signIn(page)
    // Simulate a sleeping laptop: time jumps, then timers fire once.
    await page.clock.fastForward(wait)
    await expect(page.getByTestId('login')).toBeVisible()
    if (name === 'inactivity') await expect(page.getByRole('status')).toContainText(notice)
    await expectClosed(page)
  })
}

test('the idle lock works even when browser storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => { throw new Error('blocked') }
    Storage.prototype.getItem = blocked
    Storage.prototype.setItem = blocked
  })
  await page.clock.install()
  await page.goto('/')
  await signIn(page)
  await page.clock.fastForward('31:00')
  await expect(page.getByTestId('login')).toBeVisible()
  await expectClosed(page)
})

test('activity keeps the session open past the idle limit', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  await signIn(page)
  for (let i = 0; i < 3; i++) {
    await page.clock.fastForward('20:00')
    await page.keyboard.press('Shift')
  }
  await expect(page.getByTestId('who')).toBeAttached()
})
