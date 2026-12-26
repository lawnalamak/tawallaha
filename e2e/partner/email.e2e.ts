/** Email sign-in in the preview (simulated) build. No message is ever sent. */
import { expect, type Page } from '@playwright/test'
import { noSideScroll, press, signIn, test } from './helpers'

const DEMO = 'owner@demo.example'
const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'الرئيسية' })
const demoCode = async (page: Page) => (await page.getByTestId('demo-code').innerText()).trim()
const codeField = (page: Page) => page.getByLabel('رمز التحقق')
const wrong = (code: string) => (code === '000000' ? '111111' : '000000')
const arabic = (code: string) => code.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)])

/** The phone form has an email box too, so wait for the email path before typing. */
async function useEmail(page: Page) {
  await page.getByRole('link', { name: 'البريد الإلكتروني', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ادخل ببريدك' })).toBeVisible()
}
async function askCode(page: Page, email: string) {
  await page.getByLabel('البريد الإلكتروني').fill(email)
  await press(page, 'أرسل رمز التحقق')
  await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toBeVisible()
}
async function enter(page: Page, code: string) {
  await codeField(page).fill(code)
  await press(page, 'تأكيد الرمز')
}
/** The small layout has an icon button in the top bar, the wide one a labelled button. */
const signOut = (page: Page) =>
  page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).click()

test.beforeEach(async ({ page }) => {
  await page.clock.install()
  await page.goto('/#/login')
  await useEmail(page)
})

test('signs in with an emailed code, keeps the mascot, and signs out', async ({ page }) => {
  // No phone is asked for on this path.
  await expect(page.getByLabel('الجوال')).toHaveCount(0)
  await expect(page.locator('.auth-mascot')).toBeVisible()
  await askCode(page, DEMO)
  await expect(page.getByText('لم تُرسل أي رسالة')).toBeVisible()
  await expect(page.locator('.auth-mascot')).toBeVisible()
  await noSideScroll(page)
  await enter(page, arabic(await demoCode(page)))
  await expect(home(page)).toBeVisible()
  await expect(
    page.locator('header .brand img, aside .brand img').filter({ visible: true }),
  ).toBeVisible()
  await signOut(page)
  await expect(page.getByRole('link', { name: 'البريد الإلكتروني', exact: true })).toBeVisible()
  await page.reload()
  await expect(home(page)).toHaveCount(0)
})

test('a wrong code is explained and opens nothing', async ({ page }) => {
  await askCode(page, DEMO)
  const code = await demoCode(page)
  await enter(page, wrong(code))
  await expect(page.getByRole('alert')).toContainText('الرمز غير صحيح')
  await expect(home(page)).toHaveCount(0)
  await enter(page, code)
  await expect(home(page)).toBeVisible()
})

test('too many wrong tries kill the code', async ({ page }) => {
  await askCode(page, DEMO)
  const code = await demoCode(page)
  for (let i = 0; i < 5; i++) await enter(page, wrong(code))
  await expect(page.getByRole('alert')).toContainText('محاولات خاطئة كثيرة')
  await enter(page, code)
  await expect(page.getByRole('alert')).toContainText('محاولات خاطئة كثيرة')
  await expect(home(page)).toHaveCount(0)
})

test('resend waits a minute and retires the old code', async ({ page }) => {
  await askCode(page, DEMO)
  const first = await demoCode(page)
  const resend = page.getByRole('button', { name: /أعد إرسال الرمز/ })
  await expect(resend).toBeDisabled()
  await page.clock.fastForward('01:01')
  await expect(resend).toBeEnabled()
  await resend.click()
  await expect(page.getByRole('status')).toContainText('أرسلنا رمزًا جديدًا')
  await expect(resend).toBeDisabled()
  const second = await demoCode(page)
  if (second !== first) {
    await enter(page, first)
    await expect(page.getByRole('alert')).toContainText('الرمز غير صحيح')
  }
  await enter(page, second)
  await expect(home(page)).toBeVisible()
})

test('an expired code cannot be used, a resent one can', async ({ page }) => {
  await askCode(page, DEMO)
  await page.clock.fastForward('10:05')
  await expect(page.getByText('انتهت صلاحية الرمز')).toBeVisible()
  await expect(page.getByRole('button', { name: 'تأكيد الرمز' })).toBeDisabled()
  await page.getByRole('button', { name: /أعد إرسال الرمز/ }).click()
  await expect(page.getByRole('button', { name: 'تأكيد الرمز' })).toBeEnabled()
  await enter(page, await demoCode(page))
  await expect(home(page)).toBeVisible()
})

test('the code step survives a reload, as when switching to the mail app', async ({ page }) => {
  await askCode(page, DEMO)
  const code = await demoCode(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toBeVisible()
  await enter(page, code)
  await expect(home(page)).toBeVisible()
})

test('a new email registers without a phone and is not shown as approved', async ({ page }) => {
  await askCode(page, 'new@example.com')
  await enter(page, await demoCode(page))
  await expect(page.getByRole('heading', { name: 'أكمل تسجيل نشاطك' })).toBeVisible()
  await expect(page.getByText('اعتماد النشاط كشريك خطوة منفصلة')).toBeVisible()
  await expect(page.getByLabel('الجوال')).toHaveCount(0)
  await page.getByLabel('اسم النشاط').fill('ورشة البريد')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('نجارة')
  await page.getByRole('checkbox').check()
  await press(page, 'أنشئ الحساب')
  await expect(home(page)).toBeVisible()
  await page.goto('/#/business/settings')
  await expect(page.getByText('new@example.com')).toBeVisible()
  await expect(page.getByText('حالة اعتماد النشاط: غير موثق')).toBeVisible()
  await page.goto('/#/business/profile')
  await expect(page.getByLabel(/^واتساب النشاط/)).toHaveValue('')
  // The owner has no number, and editing them must not demand one.
  await page.goto('/#/business/team')
  await press(page, 'تعديل')
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('الاسم').fill('مالك الورشة')
  await sheet.getByRole('button', { name: 'حفظ', exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('مالك الورشة').first()).toBeVisible()
})

test('an email already on a partner profile creates no second partner', async ({ page }) => {
  await askCode(page, 'demo1@example.com')
  await enter(page, await demoCode(page))
  await expect(page.getByRole('heading', { name: 'هذا البريد مكتوب في ملف شريك' })).toBeVisible()
  await expect(page.getByLabel('اسم النشاط')).toHaveCount(0)
  await press(page, 'ادخل برقم واتساب')
  await expect(page.getByRole('heading', { name: 'ادخل برقم واتساب النشاط' })).toBeVisible()
  await expect(home(page)).toHaveCount(0)
})

test('an email is linked from settings only after its own code', async ({ page }) => {
  await signIn(page, 'مطبعة المسار')
  await page.goto('/#/business/settings')
  await expect(page.getByText('لا يوجد بريد دخول مربوط')).toBeVisible()
  await press(page, 'اربط بريدًا')
  await askCode(page, 'me@example.com')
  const code = await demoCode(page)
  await enter(page, wrong(code))
  await expect(page.getByRole('alert')).toContainText('الرمز غير صحيح')
  await enter(page, code)
  // Wait for the link itself: the code step shows the address too.
  await expect(page.getByRole('status')).toContainText('رُبط البريد')
  await expect(codeField(page)).toHaveCount(0)
  await expect(page.getByText('me@example.com')).toBeVisible()

  await signOut(page)
  await useEmail(page)
  await askCode(page, 'me@example.com')
  await enter(page, await demoCode(page))
  await expect(page.getByText('مطبعة المسار').filter({ visible: true }).first()).toBeAttached()
  await expect(home(page)).toBeVisible()
})

test('a lost connection is reported and nothing is opened', async ({ page }) => {
  await signIn(page)
  await press(page, 'أدوات المحاكاة')
  await press(page, 'اقطع الاتصال')
  await signOut(page)
  await expect(page.getByRole('status')).toContainText('تعذّر الاتصال')
  await expect(home(page)).toBeVisible()
})
