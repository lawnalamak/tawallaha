import { test, expect } from '@playwright/test'

test('individual has one conversational surface, no service menus, no manual role changes', async ({
  page,
}, info) => {
  await page.goto('/demo')
  await expect(page.getByRole('heading', { name: 'وش تبي نتولّاه عنك؟' })).toBeVisible()
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(page.getByRole('button')).toHaveCount(1)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: info.outputPath('personal.png'), fullPage: true })
  const message = page.getByLabel('رسالتك')
  const send = async (text: string, expected: string) => {
    await message.fill(text)
    await page.getByRole('button', { name: 'إرسال', exact: true }).click()
    await expect(page.getByRole('log').locator('p').last()).toContainText(expected)
    await expect(message).toHaveValue('')
  }
  await send('مكيف المجلس يطلع هواء حار أبي أحد يجي اليوم بعد المغرب', 'وش الحي')
  await page.reload()
  await expect(page.getByRole('log')).toContainText('وش الحي')
  await send('الفناتير، سبليت', 'أرسل التفاصيل')
  await send('نعم', 'للكشف فقط')
  await page.screenshot({ path: info.outputPath('reply.png'), fullPage: true })
  await send('فاوض الأرخص', '75 ريال')
  await send('احجز الأرخص', 'أؤكد')
  await send('نعم', 'تأكيد تجريبي')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.reload()
  await expect(page.getByRole('log')).toContainText('تأكيد تجريبي')
})

test('lost reply in conversation is recovered without repeating the user message', async ({ page }) => {
  await page.goto('/demo')
  await page.route('**/api/demo/*', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fetch()
      await route.abort('failed')
    } else await route.continue()
  })
  await page.getByLabel('رسالتك').fill('مكيف المجلس ما يبرد')
  await page.getByRole('button', { name: 'إرسال' }).click()
  await expect(page.getByRole('log')).toContainText('وش نوع المكيف')
  await expect(page.getByLabel('رسالتك')).toHaveValue('')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('log').locator('p')).toHaveCount(2)
})
