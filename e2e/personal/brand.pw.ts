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

test('الشخصية مكان علامة الصح في أعلى الرئيسية وجانب الكمبيوتر', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await expectUntouched(page.locator('.brand img.friend'), 44)
  const side = page.locator('.nav img.friend')
  if (page.viewportSize()!.width >= 900) await expectUntouched(side, 56)
  else await expect(side).toBeHidden()
  await expect(page.locator('svg.mark')).toHaveCount(0)
})

test('أيقونات التثبيت والمتصفح من الشخصية المعتمدة', async ({ page }) => {
  await page.goto('/')
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  const linked = await page
    .locator('link[rel~="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).getAttribute('href')!))
  const icons: { src: string; purpose?: string }[] = [
    ...manifest.icons,
    ...linked.map((src) => ({ src })),
  ]
  expect(icons).toHaveLength(5)

  for (const { src, purpose } of icons) {
    const seen = await page.evaluate(async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const side = image.naturalWidth
      const context = new OffscreenCanvas(side, side).getContext('2d')!
      context.drawImage(image, 0, 0)
      const data = context.getImageData(0, 0, side, side).data
      let blue = 0
      let orange = 0
      let farthest = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = data.subarray(i, i + 4)
        if (a < 128) continue
        if (b > 180 && r < 60 && g < 140) blue++
        if (r > 200 && g > 70 && g < 170 && b < 60) orange++
        if (r > 245 && g > 245 && b > 245) continue
        const x = ((i / 4) % side) + 0.5 - side / 2
        const y = Math.floor(i / 4 / side) + 0.5 - side / 2
        farthest = Math.max(farthest, Math.hypot(x, y) / side)
      }
      return { blue: blue / (side * side), orange: orange / (side * side), farthest }
    }, new URL(src, page.url()).href)
    // جسم الشخصية أزرق وعيناها برتقاليتان؛ العلامة القديمة بنفسجية بلا هذا ولا ذاك.
    expect(seen.blue, src).toBeGreaterThan(0.15)
    expect(seen.orange, src).toBeGreaterThan(0.005)
    // الأيقونة المقنعة: لا يقص قناع النظام شيئًا من الشخصية.
    if (purpose === 'maskable') expect(seen.farthest, src).toBeLessThanOrEqual(0.4)
  }
})
