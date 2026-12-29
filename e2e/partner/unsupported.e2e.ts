/** A button the live server cannot carry out is not shown. */
import { expect, type Page } from '@playwright/test'
import type { LocalServer } from './local-server'
import { test } from './server-test'

async function open(page: Page, server: LocalServer, route: string, title: string) {
  await page.goto(server.whatsappLink('biz_a'))
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible()
  await page.evaluate((hash) => void (location.hash = hash), `#/${route}`)
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
}

test('support offers the email address and no ticket form the server cannot take', async ({
  page,
  server,
}) => {
  await open(page, server, 'business/support', 'الدعم الفني')
  await expect(page.locator('main a[href^="mailto:"]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'أرسل للدعم' })).toHaveCount(0)
  await expect(page.locator('main form')).toHaveCount(0)
})

test('time off is left out when the server takes the profile but not availability', async ({
  page,
  server,
}) => {
  server.distribution.offered = true
  server.distribution.capabilities = ['profile']
  await open(page, server, 'business/hours', 'أوقات العمل والإجازات')
  await expect(page.locator('main').getByRole('button', { name: 'حفظ', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'أضف إجازة' })).toHaveCount(0)
})

test('settings leaves out alert switches the server cannot save, and takes deletion by email', async ({
  page,
  server,
}) => {
  await open(page, server, 'business/settings', 'الإعدادات والخصوصية')
  await expect(page.locator('main input[type="checkbox"]')).toHaveCount(0)
  await expect(page.locator('main').getByRole('link', { name: 'اطلب حذف بياناتي' })).toHaveAttribute(
    'href',
    /^mailto:/,
  )
  await expect(page.locator('main').getByRole('button', { name: 'اطلب حذف بياناتي' })).toHaveCount(0)
})
