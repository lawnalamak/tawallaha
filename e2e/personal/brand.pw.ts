import { createHash } from 'node:crypto'
import { expect, test, type Locator } from '@playwright/test'

/** بصمة الأصل المعتمد TW-BRAND-01 (release/tawallaha-independent/assets/friend.webp). */
const APPROVED = '5248df779a5a1e32e99098b58f2b66216d7cf0004e6b51feca7bf5638d79f91e'

async function expectUntouched(image: Locator, width: number) {
  await expect(image).toBeVisible()
  const shown = await image.evaluate(async (node) => {
    const img = node as HTMLImageElement
    await img.decode()
    const style = getComputedStyle(img)
    const rect = img.getBoundingClientRect()
    return {
      source: [img.naturalWidth, img.naturalHeight],
      size: [Math.round(rect.width), Math.round(rect.height)],
      inside: rect.left >= 0 && rect.right <= document.documentElement.clientWidth,
      look: [style.objectFit, style.borderRadius, style.filter, style.clipPath, style.opacity],
    }
  })
  expect(shown.source).toEqual([1254, 1254])
  expect(shown.size).toEqual([width, width])
  expect(shown.inside).toBe(true)
  expect(shown.look).toEqual(['contain', '0px', 'none', 'none', '1'])
}

for (const scheme of ['light', 'dark'] as const) {
  test(`الشخصية المعتمدة كاملة دون تغيير في الترحيب والمحادثة (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/')
    const hello = page.locator('img.friend.hello')
    const { width, height } = page.viewportSize()!
    await expectUntouched(hello, Math.round(Math.min(240, width * 0.64, height * 0.32)))

    const file = await page.request.get('/brand/friend.webp')
    expect(
      createHash('sha256')
        .update(await file.body())
        .digest('hex'),
    ).toBe(APPROVED)

    await page.getByRole('button', { name: 'ابدأ الآن' }).click()
    const box = page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
    await box.fill('دور لي فني مكيف')
    await page.getByRole('button', { name: 'أرسل', exact: true }).click()
    await expectUntouched(page.getByRole('img', { name: 'تولاها' }).first(), 48)
    await expect(page.locator('.message.mine img.friend')).toHaveCount(0)
  })
}
