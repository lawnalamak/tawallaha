import { test, expect } from '@playwright/test'

test('public landing page works without the pilot APIs', async ({ page }, info) => {
  const requests: string[] = []
  page.on('request', (req) => requests.push(req.url()))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('نتولّاها')
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.images[0].naturalWidth)).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('landing.png'), fullPage: true })
  await page.getByRole('button', { name: 'شارك تولاها' }).click()
  await expect(page.getByRole('dialog')).toContainText('محلي')
  await page.getByRole('button', { name: 'إغلاق' }).click()
  await page.getByRole('link', { name: 'جرّبها بمثال' }).click()
  await expect(page).toHaveURL(/#demo$/)
  const next = page.getByRole('button', { name: 'المثال التالي' })
  const change = page.locator('.change')
  const outcome = page.locator('#outcome')
  for (const [request, original, modified] of [
    ['كرسي الوالد', 'الأربعاء', 'الثلاثاء'],
    ['ضيوف', '١٣٠', '٢١٠'],
    ['شقة', '٥ دقايق', 'موقف خاص'],
    ['العرضين', '١٠ ريالات', '٥٠ ريال'],
    ['ذكّرني', 'الاثنين', 'تاريخ الاستلام'],
  ]) {
    await expect(page.locator('.request')).toContainText(request)
    await expect(change).toHaveAttribute('aria-pressed', 'false')
    await expect(outcome).toContainText(original)
    await change.click()
    await expect(outcome).toContainText(modified)
    await expect(change).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await change.click()
    await expect(outcome).toContainText(original)
    await change.click()
    await next.click()
  }
  await expect(page.locator('.request')).toContainText('كرسي الوالد')
  await page.getByRole('button', { name: 'المثال السابق' }).click()
  await expect(page.locator('.request')).toContainText('ذكّرني')
  await page.getByRole('link', { name: 'العودة للأعلى', exact: false }).click()
  const menu = page.getByRole('button', { name: 'القائمة' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('link', { name: 'الأسئلة الشائعة' }).click()
  await page.locator('summary').first().click()
  await expect(page.locator('details').first().locator('p')).toBeVisible()
  expect(
    requests.some((url) => !url.startsWith('http://127.0.0.1:4317/') || url.includes('/api/')),
  ).toBe(false)
})
