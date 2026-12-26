import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, type Locator } from '@playwright/test'
import { signIn, test } from './helpers'

/** TW-BRAND-01: the approved character, the very same bytes as the shared site asset. */
const APPROVED = '5248df779a5a1e32e99098b58f2b66216d7cf0004e6b51feca7bf5638d79f91e'

async function shownWhole(image: Locator, atLeast: number) {
  await expect(image).toBeVisible()
  const box = await image.evaluate((img: HTMLImageElement) => ({
    natural: [img.naturalWidth, img.naturalHeight],
    shown: [img.getBoundingClientRect().width, img.getBoundingClientRect().height],
  }))
  expect(box.natural).toEqual([1254, 1254])
  expect(Math.abs(box.shown[0] - box.shown[1])).toBeLessThan(1)
  expect(box.shown[0]).toBeGreaterThanOrEqual(atLeast)
}

test('the portal ships the approved asset unchanged', () => {
  const file = readFileSync(new URL('../../src/portals/partner/assets/friend.webp', import.meta.url))
  expect(createHash('sha256').update(file).digest('hex')).toBe(APPROVED)
})

test('the character is clear and undistorted on sign-in and in the menu header', async ({ page }) => {
  const project = test.info().project.name
  await page.goto('/')
  await shownWhole(page.locator('.auth-mascot'), 120)
  await shownWhole(page.locator('.auth-story .brand img'), 44)
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/brand-${project}-login.png` })
  await signIn(page)
  await shownWhole(page.locator('.brand img').filter({ visible: true }), 44)
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/brand-${project}-home.png` })
})

test('the character stays on every step of the email path', async ({ page }) => {
  const project = test.info().project.name
  const shot = async (name: string) =>
    process.env.SHOTS &&
    (await page.screenshot({ path: `${process.env.SHOTS}/email-${project}-${name}.png` }))
  await page.goto('/#/login/email')
  await shownWhole(page.locator('.auth-mascot'), 120)
  await shot('start')
  await page.getByLabel('البريد الإلكتروني').fill('new@example.com')
  await page.getByRole('button', { name: 'أرسل رمز التحقق' }).click()
  await expect(page.getByTestId('demo-code')).toBeVisible()
  await shownWhole(page.locator('.auth-mascot'), 120)
  await shot('code')
  await page.getByLabel('رمز التحقق').fill(await page.getByTestId('demo-code').innerText())
  await page.getByRole('button', { name: 'تأكيد الرمز' }).click()
  await expect(page.getByRole('heading', { name: 'أكمل تسجيل نشاطك' })).toBeVisible()
  await shownWhole(page.locator('.auth-mascot'), 120)
  await shot('register')
})
