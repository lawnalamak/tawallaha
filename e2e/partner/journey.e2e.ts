import { expect } from '@playwright/test'
import { customer, newRequest, press, sendOffer, signIn, test } from './helpers'

test('from a new opportunity to negotiation, execution and a confirmed close', async ({ page }) => {
  await signIn(page)
  await newRequest(page)
  const privacy = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'خصوصية العميل' }) })
  await expect(privacy).toContainText('لا يظهران إلا بموافقته')

  await sendOffer(page, '300')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')

  await customer(page, 'العميل يطلب تخفيضًا')
  await expect(page.locator('#next-step')).toHaveText('قدّم سعرًا أقل أو أبقِ عرضك')
  await press(page, 'عدّل العرض')
  await page.getByLabel('السعر', { exact: true }).fill('300')
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('alert').filter({ hasText: 'أقل' }).first()).toBeVisible()
  await page.getByLabel('السعر', { exact: true }).fill('260')
  await press(page, 'راجع قبل الإرسال')
  await press(page, 'أرسل العرض')
  await expect(page.getByText('الإصدار 2')).toBeVisible()

  await customer(page, 'العميل يختار عرضي')
  await press(page, 'أكّد الموعد')
  await expect(page.locator('#next-step')).toHaveText('ابدأ التنفيذ عند وصولك')

  await press(page, 'اقترح موعدًا آخر')
  let dialog = page.getByRole('dialog')
  const later = new Date(Date.now() + 72 * 3_600_000).toISOString().slice(0, 16)
  await dialog.locator('input[type="datetime-local"]').fill(later)
  await dialog.locator('textarea, input[type="text"], input:not([type])').last().fill('ظرف طارئ')
  await dialog.getByRole('button', { name: 'اقترح موعدًا آخر' }).click()
  await expect(dialog).toBeHidden()
  await customer(page, 'العميل يقبل الموعد')

  await press(page, 'بدأت التنفيذ')
  await expect(page.locator('#next-step')).toHaveText('عند الانتهاء أبلغ العميل')

  await press(page, 'أرفق إثبات الإنجاز')
  dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'done.png',
    mimeType: 'image/png',
    buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
  })
  await dialog.getByRole('button', { name: 'أرفق إثبات الإنجاز' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: 'إثبات الإنجاز' })).toBeVisible()

  await press(page, 'انتهيت من العمل')
  dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill('تم تنظيف الوحدتين')
  await dialog.getByRole('button', { name: 'انتهيت من العمل' }).click()
  await expect(page.locator('#next-step')).toContainText('بانتظار تأكيد العميل')

  await customer(page, 'العميل يعترض')
  await press(page, 'رد على الاعتراض')
  dialog = page.getByRole('dialog')
  await dialog.locator('textarea').fill('سأمر عليك غدًا')
  await dialog.getByRole('button', { name: 'رد على الاعتراض' }).click()
  await expect(dialog).toBeHidden()

  await customer(page, 'العميل يؤكد الاكتمال')
  await expect(page.locator('#next-step')).toHaveText('اكتمل الطلب.')
  await expect(page.getByRole('heading', { name: 'تقييم العميل' })).toBeVisible()
})

test('decline, withdraw and expiry close the door on a request', async ({ page }) => {
  await signIn(page)
  await newRequest(page)
  await press(page, 'اعتذر عن الطلب')
  await page.getByRole('dialog').getByRole('button', { name: 'اعتذر عن الطلب' }).click()
  await expect(page.locator('#next-step')).toHaveText('اعتذرت عن هذا الطلب.')
  await expect(page.getByRole('button', { name: 'أرسل عرضًا' })).toHaveCount(0)

  await newRequest(page)
  await sendOffer(page, '90')
  await press(page, 'اسحب العرض')
  await page.getByRole('dialog').getByRole('button', { name: 'اسحب العرض' }).click()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا' })).toBeVisible()

  await customer(page, 'أنهِ المهلة')
  await expect(page.locator('#next-step')).toContainText('انتهت المهلة')
})

test('a dropped connection keeps what was typed and sends once', async ({ page }) => {
  await signIn(page)
  await newRequest(page)
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill('150')
  await press(page, 'راجع قبل الإرسال')
  await customer(page, 'اقطع الاتصال')
  await press(page, 'أرسل العرض')
  await expect(page.getByText('تعذّر الاتصال').first()).toBeVisible()
  await customer(page, 'أعد الاتصال')
  await page.getByRole('button', { name: 'أرسل العرض' }).dblclick()
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  await expect(page.getByText('الإصدار 1')).toBeVisible()
  await expect(page.getByText('الإصدار 2')).toHaveCount(0)
})

test('an unfinished offer is kept as a draft', async ({ page }) => {
  await signIn(page)
  await newRequest(page)
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill('420')
  await page.reload()
  await expect(page.getByLabel('السعر', { exact: true })).toHaveValue('420')
})
