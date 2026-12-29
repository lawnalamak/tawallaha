import { expect } from '@playwright/test'
import { newRequest, press, signIn, test } from './helpers'

test('registration validates, verifies and starts receiving only after consent', async ({ page }) => {
  await page.goto('/#/register')
  await press(page, 'أنشئ الحساب وتحقق')
  await expect(page.getByRole('alert').first()).toBeVisible()
  await page.getByLabel('اسم النشاط').fill('ورشة اختبار')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('نجارة')
  await page.getByLabel('رقم الجوال').fill('0500000077')
  await page.getByLabel('البريد الإلكتروني').fill('test@example.com')
  await page.getByLabel(/أوافق على حفظ بيانات نشاطي/).check()
  await press(page, 'أنشئ الحساب وتحقق')
  await press(page, 'أكمل التحقق (محاكاة)')
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  await press(page, 'أوافق وابدأ الاستقبال')
  await expect(page.getByText('تستقبل الفرص')).toBeVisible()

  await press(page, 'إيقاف مؤقت')
  const dialog = page.getByRole('dialog')
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'إيقاف مؤقت' }).click()
  await expect(page.getByText('استقبال الفرص متوقف')).toBeVisible()
  await press(page, 'استئناف الاستقبال')
  await expect(page.getByText('تستقبل الفرص')).toBeVisible()
})

test('login checks its fields and signs in a known number', async ({ page }) => {
  await page.goto('/')
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByRole('alert')).toHaveCount(2)
  await page.getByText('ما أقدر أدخل').click()
  await expect(page.getByRole('link', { name: 'راسل الدعم' })).toBeVisible()
})

test('a partner cannot open another partner’s request', async ({ page }) => {
  await signIn(page)
  await newRequest(page)
  const url = page.url()
  const reference = (await page.locator('.page-head bdi').innerText()).trim()
  if ((page.viewportSize()?.width ?? 0) <= 820)
    await page.getByRole('button', { name: 'تسجيل الخروج' }).first().click()
  else await press(page, 'تسجيل الخروج')
  await signIn(page, 'مطبعة المسار')
  await page.goto(url)
  await expect(page.getByText('هذا الطلب غير متاح لهذا الحساب')).toBeVisible()
  await expect(page.getByText(reference)).toHaveCount(0)
})

test('roles only see the actions they are allowed to take', async ({ page }) => {
  await signIn(page, 'مطبعة المسار', 'مشاهد')
  await page.goto('/#/requests?tab=new')
  await page.locator('.request-row').first().click()
  await expect(page.locator('#next-step')).toBeVisible()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا' })).toHaveCount(0)
  await page.goto('/#/business/profile')
  await expect(page.getByText('صلاحيتك للعرض فقط')).toBeVisible()
  // Still disabled for this role, and now not shown at all.
  const save = page.locator('fieldset button', { hasText: 'حفظ' })
  await expect(save).toBeDisabled()
  await expect(save).toBeHidden()
})

test('signed-out visitors cannot reach inside pages', async ({ page }) => {
  await page.goto('/#/business/team')
  await expect(page.getByRole('button', { name: 'تحقق عبر واتساب' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'الموظفون والصلاحيات' })).toHaveCount(0)
})
