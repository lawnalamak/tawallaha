/** An unsent offer is for the person who wrote it, on a phone that others may use. */
import { expect, type Page } from '@playwright/test'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const price = (page: Page) => page.getByLabel('السعر', { exact: true })
const drafts = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tawallaha.partner.draft.')))

/** Signs in and opens the offer page of the first business's untouched request. */
async function onOffer(page: Page, server: LocalServer, employee?: string) {
  await page.goto(server.whatsappLink('biz_a', employee))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  await page.evaluate(() => void (location.hash = '#/requests/req_biz_a_0/offer'))
  await expect(price(page)).toBeVisible()
}

async function startOffer(page: Page, server: LocalServer) {
  await onOffer(page, server)
  await price(page).fill('437')
  await expect.poll(() => drafts(page)).toHaveLength(1)
}

test('a colleague on the same device does not get another person’s unsent offer', async ({
  page,
  server,
}) => {
  await startOffer(page, server)
  // The next person signs in without the first having signed out, as when a session ends.
  server.endSessions()
  await onOffer(page, server, 'biz_a_e2')
  await expect(price(page)).toHaveValue('')
})

test('the writer finds the unsent offer again after the session ends', async ({ page, server }) => {
  await startOffer(page, server)
  server.endSessions()
  await onOffer(page, server)
  await expect(price(page)).toHaveValue('437')
})

test('signing out removes unsent offers from the device', async ({ page, server }) => {
  await startOffer(page, server)
  await page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).first().click()
  await expect(page.getByLabel('رقم الجوال')).toBeVisible()
  await expect.poll(() => drafts(page)).toEqual([])
})
