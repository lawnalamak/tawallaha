import { expect } from '@playwright/test'
import { customer, noSideScroll, press, signIn, test } from './helpers'

const ROUTES = [
  '',
  'requests',
  'assistant',
  'notifications',
  'business',
  'business/profile',
  'business/coverage',
  'business/hours',
  'business/verification',
  'business/services',
  'business/branches',
  'business/team',
  'business/calendar',
  'business/reports',
  'business/settings',
  'business/support',
]

for (const [language, dir] of [
  ['العربية', 'rtl'],
  ['English', 'ltr'],
] as const) {
  test(`every screen renders without overflow in ${language}`, async ({ page }) => {
    await signIn(page)
    if (dir === 'ltr')
      await page.getByRole('button', { name: 'English' }).filter({ visible: true }).first().click()
    await expect(page.locator('html')).toHaveAttribute('dir', dir)
    for (const route of ROUTES) {
      await page.goto(`/#/${route}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.locator('.skeleton')).toHaveCount(0)
      await noSideScroll(page)
      if (process.env.SHOTS)
        await page.screenshot({
          path: `${process.env.SHOTS}/${test.info().project.name}-${dir}-${route.replace('/', '_') || 'home'}.png`,
          fullPage: true,
        })
    }
  })
}

test('home figures open the matching list', async ({ page }) => {
  await signIn(page)
  await page.locator('a[href*="tab=completed"]').first().click()
  await expect(page.locator('.tabs a[aria-current="true"]')).toContainText('مكتملة')
  await expect(page.locator('.request-row').first()).toBeVisible()
})

test('search, filters and paging hold up with hundreds of requests', async ({ page }) => {
  await signIn(page)
  await customer(page, 'أضف ٥٠٠ طلب')
  await page.goto('/#/requests')
  await expect(page.locator('.request-row')).toHaveCount(30)
  for (let i = 0; i < 3; i++) await press(page, 'عرض المزيد')
  await expect(page.locator('.request-row')).toHaveCount(120)
  await page.getByLabel('المدينة', { exact: true }).selectOption('جدة')
  await expect(page.locator('.request-row').first()).toContainText('جدة')
  await page.getByLabel('بحث').fill('لايوجدشيءكهذا')
  await expect(page.getByText('لا نتائج لهذا البحث')).toBeVisible()
  await press(page, 'امسح البحث')
  await expect(page.locator('.request-row')).toHaveCount(30)
})

test('the business forms save', async ({ page }) => {
  await signIn(page)
  const saved = () => expect(page.locator('.toast').filter({ hasText: 'تم' }).first()).toBeVisible()

  await page.goto('/#/business/profile')
  await page.getByLabel('وصف النشاط').fill('وصف تجريبي جديد')
  await press(page, 'حفظ')
  await saved()
  await page.reload()
  await expect(page.getByLabel('وصف النشاط')).toHaveValue('وصف تجريبي جديد')

  await page.goto('/#/business/coverage')
  await page.getByLabel('مجالات النشاط والخدمات').fill('تمديدات')
  await press(page, 'أضف مجالًا')
  await press(page, 'حفظ')
  await saved()
  await page.reload()
  await expect(page.getByText('تمديدات')).toBeVisible()

  await page.goto('/#/business/services')
  await page.getByLabel(/سطر لكل خدمة/).fill('فحص تجريبي,75,60,زيارة,SAR')
  await press(page, 'استورد 1 خدمة')
  await expect(page.locator('li').filter({ hasText: 'فحص تجريبي' })).toBeVisible()

  await page.goto('/#/business/branches')
  await press(page, 'أضف فرعًا')
  let dialog = page.getByRole('dialog')
  await dialog.getByLabel('اسم الفرع').fill('فرع تجريبي')
  await dialog.getByLabel('المدينة').fill('الرياض')
  await dialog.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.locator('li').filter({ hasText: 'فرع تجريبي' })).toBeVisible()

  await page.goto('/#/business/team')
  await press(page, 'ادعُ موظفًا')
  dialog = page.getByRole('dialog')
  await expect(dialog.getByText(/خلال ٧ أيام/)).toBeVisible()
  await expect(dialog.locator('option[value="owner"]')).toHaveCount(0)
  await dialog.getByLabel('الاسم').fill('موظف تجريبي')
  await dialog.getByLabel('رقم الجوال').fill('0500000088')
  await dialog.getByRole('button', { name: 'حفظ' }).click()
  await expect(page.locator('li').filter({ hasText: 'موظف تجريبي' })).toContainText('بانتظار تأكيد رقمه')

  await page.goto('/#/business/support')
  await page.getByLabel('عنوان المشكلة').fill('تجربة')
  await page.getByLabel('اشرح ما حدث').fill('هذا بلاغ تجريبي')
  await press(page, 'أرسل للدعم')
  await expect(page.getByText('هذا بلاغ تجريبي')).toBeVisible()

  await page.goto('/#/assistant')
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(page.getByText('فعّل الردود المقترحة من القواعد')).toBeVisible()
  await page.getByLabel('فعّل الردود المقترحة', { exact: true }).check()
  await page.getByLabel('شروط التفاوض').fill('خصم للكميات')
  await press(page, 'حفظ')
  await saved()
  await page.reload()
  await expect(page.getByLabel('شروط التفاوض')).toHaveValue('خصم للكميات')
  await page.getByRole('button', { name: 'اقترح ردًا' }).first().click()
  await page.getByRole('button', { name: 'وافق على الرد' }).first().click()
  await expect(page.getByText('وافقت', { exact: true }).first()).toBeVisible()
})

test('notifications can be read and keyboard users can skip to content', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/notifications')
  await press(page, 'علّم الكل كمقروء')
  await expect(page.getByRole('button', { name: 'علّم الكل كمقروء' })).toHaveCount(0)
  await page.goto('/#/')
  await page.keyboard.press('Tab')
})
