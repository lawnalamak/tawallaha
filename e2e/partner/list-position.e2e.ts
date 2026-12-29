/** Coming back from a request finds the list as it was left. */
import { expect, type Page } from '@playwright/test'
import { customer, signIn, test } from './helpers'

const rows = (page: Page) => page.locator('a.request-row')
const back = (page: Page) => page.locator('.page-head').getByRole('link', { name: 'رجوع' })

/** Open the list sorted by newest, scroll to its end and open the last request. */
async function openTheLastOne(page: Page) {
  await page.goto('/#/requests')
  await page.getByRole('combobox', { name: 'الترتيب' }).selectOption('newest')
  await rows(page).last().scrollIntoViewIfNeeded()
  const left = await page.evaluate(() => scrollY)
  expect(left).toBeGreaterThan(0)
  await rows(page).last().click()
  await expect(back(page)).toBeVisible()
  return left
}

async function expectLeftAsItWas(page: Page, left: number) {
  await expect(page).toHaveURL(/#\/requests\?.*sort=newest/)
  await expect.poll(async () => Math.abs((await page.evaluate(() => scrollY)) - left)).toBeLessThan(4)
}

test('the back link returns to the same filters and place in the list', async ({ page }) => {
  await signIn(page)
  const left = await openTheLastOne(page)
  await back(page).click()
  await expectLeftAsItWas(page, left)
})

test('the browser back button returns to the same place in the list', async ({ page }) => {
  await signIn(page)
  const left = await openTheLastOne(page)
  await page.goBack()
  await expectLeftAsItWas(page, left)
})

test('choosing the list from the menu starts it at the top', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/requests')
  await rows(page).last().click()
  await expect(back(page)).toBeVisible()
  const menu = page.getByRole('navigation')
  await menu.getByRole('link', { name: /^الرئيسية/ }).first().click()
  await menu.getByRole('link', { name: /^الطلبات/ }).first().click()
  await expect(rows(page).first()).toBeVisible()
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('a list that was lengthened comes back as long as it was', async ({ page }) => {
  await signIn(page)
  for (let i = 0; i < 30; i++) await customer(page, 'أوصل فرصة جديدة')
  await page.goto('/#/requests')
  await page.getByRole('button', { name: 'عرض المزيد', exact: true }).click()
  await expect.poll(() => rows(page).count()).toBeGreaterThan(30)
  const shown = await rows(page).count()
  await rows(page).last().scrollIntoViewIfNeeded()
  const left = await page.evaluate(() => scrollY)
  await rows(page).last().click()
  await back(page).click()
  await expect(rows(page)).toHaveCount(shown)
  await expect.poll(async () => Math.abs((await page.evaluate(() => scrollY)) - left)).toBeLessThan(4)
})
