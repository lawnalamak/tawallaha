/** What differs inside the installed phone app, with the native shell stood in for. */
import { expect } from '@playwright/test'
import { test } from './server-test'

test('the installed app offers no in-app call and keeps no service worker', async ({
  page,
  server,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { Capacitor: object; registered: number }
    w.Capacitor = { isNativePlatform: () => true }
    w.registered = 0
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        register: async () => void w.registered++,
        getRegistration: async () => undefined,
      },
      configurable: true,
    })
  })
  await page.goto(server.whatsappLink('biz_a'))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'استقبال مكالمة من تولاها' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { registered: number }).registered)).toBe(0)
})

test('the web app still receives the owner’s call inside the portal', async ({ page, server }) => {
  await page.goto(server.whatsappLink('biz_a'))
  await expect(page.getByRole('button', { name: 'استقبال مكالمة من تولاها' })).toBeVisible()
})
