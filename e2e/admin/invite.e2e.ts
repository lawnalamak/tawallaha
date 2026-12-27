// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { expect, test, type Page } from './deps'
import { expectClosed, signIn } from './helpers'

const EMAIL = 'new.person@example.test'
const PASSWORD = 'fake-invite-password'

async function invite(page: Page, role: string) {
  await page.goto('/#/staff')
  await page.getByRole('button', { name: 'دعوة موظف' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('الاسم | البريد | الدور').fill(`موظف مدعو | ${EMAIL} | ${role}`)
  await dialog.getByLabel('السبب').fill('دعوة موظف للاختبار')
  await dialog.locator('button.primary').click()
  await expect(page.getByRole('row').filter({ hasText: EMAIL })).toContainText('دعوة معلقة')
}
const submitLogin = async (page: Page, password: string) => {
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL)
  await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'متابعة' }).click()
}

test('an invited employee activates, then signs in with email, password and code; no phone anywhere @mobile', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  await invite(page, 'viewer')
  await page.getByRole('button', { name: 'خروج' }).click()

  // Invited but not activated: the account cannot sign in yet.
  await submitLogin(page, PASSWORD)
  await expect(page.getByRole('alert')).toContainText('غير صحيحة')
  await expectClosed(page)

  await page.getByRole('button', { name: 'تفعيل الحساب لأول مرة' }).click()
  await page.getByLabel('دعوة تجريبية').selectOption({ label: EMAIL })
  await page.getByLabel('كلمة مرور جديدة').fill('short')
  await page.getByLabel('تأكيد كلمة المرور').fill('short')
  await page.getByRole('button', { name: 'متابعة' }).click()
  await expect(page.getByRole('alert')).toContainText('12')
  await page.getByLabel('كلمة مرور جديدة').fill(PASSWORD)
  await page.getByLabel('تأكيد كلمة المرور').fill(PASSWORD)
  await page.getByRole('button', { name: 'متابعة' }).click()
  await expect(page.getByTestId('qr')).toBeVisible()
  await expect(page.locator('input[type=tel]')).toHaveCount(0)
  await page.getByLabel('رمز التحقق').fill(await page.getByTestId('demo-code').innerText())
  await page.getByRole('button', { name: 'تفعيل الحساب' }).click()
  await expect(page.getByRole('status')).toContainText('تم تفعيل الحساب')
  // Activation alone opens nothing.
  await expectClosed(page)

  await expect(page.locator('input[type=tel]')).toHaveCount(0)
  await submitLogin(page, PASSWORD)
  await expectClosed(page)
  await page.getByLabel('رمز التحقق').fill(await page.getByTestId('demo-code').innerText())
  await page.getByRole('button', { name: 'تحقق ودخول' }).click()
  await expect(page.getByTestId('who')).toContainText('موظف مدعو')
  // Exactly the invited role: no staff management.
  await expect(page.getByRole('navigation', { name: 'الأقسام' }).getByRole('link', { name: 'الموظفون والصلاحيات' })).toHaveCount(0)
})

test('there is no open sign-up: activation needs an issued invitation', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'تفعيل الحساب لأول مرة' }).click()
  await expect(page.getByLabel('دعوة تجريبية').locator('option')).toHaveCount(1)
  await page.getByLabel('رمز الدعوة').fill('made-up-invitation')
  await page.getByLabel('كلمة مرور جديدة').fill(PASSWORD)
  await page.getByLabel('تأكيد كلمة المرور').fill(PASSWORD)
  await page.getByRole('button', { name: 'متابعة' }).click()
  await expect(page.getByRole('alert')).toContainText('الدعوة غير صالحة')
  await expect(page.getByTestId('qr')).toHaveCount(0)
  await expectClosed(page)
})
