// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
/** What is on screen while it is being read again, and when the source behind it changes. */
import { expect, test, type Page } from './deps'
import { signIn, sources } from './local'

const rows = (page: Page) => page.locator('.content tbody tr')
const loading = (page: Page) => page.getByText('جارٍ التحميل…')
const side = (page: Page) => page.getByTestId('separate-index')
const checking = (page: Page) => page.getByTestId('checking-source')
const ON_FIRST = { requests: 'paged', users: 'paged', index: 'paged' }
const ON_SIDE = { requests: 'recovered', users: 'recovered', index: 'recovered' }
/** The pages ask again every ten seconds. */
const POLL = { timeout: 15_000 }

/** Holds every answer of `path` until it is let go. */
async function hold(page: Page, path: string) {
  const held = []
  const url = `**/api/admin/${path}`
  await page.route(url, (route) => void held.push(route))
  return async () => {
    await page.unroute(url)
    for (const route of held.splice(0)) await route.continue().catch(() => {})
  }
}

test.afterEach(async ({ page }) => void (await sources(page, {})))

test('records that take long to read again are not left on screen meanwhile', async ({ page }) => {
  await sources(page, ON_FIRST)
  await signIn(page, 'renew')
  await page.goto('/admin/#/requests')
  await expect(rows(page)).toHaveCount(25)
  const stage = page.locator('.stage b').first()
  await expect(stage).toHaveText('60')

  const release = await hold(page, 'list/requests')
  await expect(rows(page)).toHaveCount(0, POLL)
  await expect(loading(page)).toBeVisible()
  await expect(stage).toHaveText('—')
  await release()
  await expect(rows(page)).toHaveCount(25)
  await expect(stage).toHaveText('60')
})

test('when the source changes, what the old one gave leaves a screen that never asks again by itself', async ({ page }) => {
  await sources(page, ON_FIRST)
  await signIn(page, 'renewlist')
  await page.goto('/admin/#/users')
  await expect(rows(page)).toHaveCount(3)
  await expect(side(page)).toHaveCount(0)

  const release = await hold(page, 'list/users')
  await sources(page, ON_SIDE)
  await expect(side(page)).toContainText('after-typo', POLL)
  await expect(rows(page)).toHaveCount(0, { timeout: 500 })
  await expect(loading(page)).toBeVisible()
  await release()
  await expect(rows(page)).toHaveCount(3)
})

test('the name of the previous source is not shown while the source is checked again', async ({ page }) => {
  await sources(page, ON_SIDE)
  await signIn(page, 'renewname')
  await expect(side(page)).toContainText('after-typo')

  const release = await hold(page, 'index')
  await expect(checking(page)).toContainText('يجري التحقق من مصدر السجلات', POLL)
  await expect(side(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('after-typo')
  await release()
  await expect(side(page)).toContainText('after-typo')
  await expect(checking(page)).toHaveCount(0)
})

test('a first check that takes long says so rather than nothing', async ({ page }) => {
  await sources(page, ON_FIRST)
  const release = await hold(page, 'index')
  await signIn(page, 'renewfirst')
  await expect(checking(page)).toBeVisible()
  await release()
  await expect(checking(page)).toHaveCount(0)
})
