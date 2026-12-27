/**
 * TA-13: a partner who registered by email, with no number, in the server build. The switchboard is
 * a stand-in; none exists.
 */
import { expect } from '@playwright/test'
import { press, sendOffer } from './helpers'
import { open, register, test } from './switchboard-fixture'

const DIRECT = 'تظهر هنا الطلبات المربوطة بحسابك، دون رقم العميل.'

test('an email partner opens a linked request, sends one offer and takes it back', async ({
  page,
  api,
}) => {
  const partnerId = await register(page, api)
  await expect(page.getByText(DIRECT)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })).toHaveCount(0)
  await open(page, '#/requests')
  await expect(page.getByRole('heading', { name: 'استقبال الطلبات غير مفعّل' })).toHaveCount(0)

  const id = api.board.link(partnerId)
  await open(page, `#/requests/${id}`)
  await sendOffer(page, '200')
  expect(api.board.offerOf(id)).toMatchObject({ price: 200, withdrawn: false })
  await expect(page.locator('a[href^="https://wa.me/"]')).toHaveCount(0)

  await press(page, 'اسحب العرض')
  const sheet = page.getByRole('dialog', { name: 'اسحب العرض' })
  await sheet.getByRole('button', { name: 'اسحب العرض', exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا', exact: true })).toBeVisible()
  expect(api.board.offerOf(id)).toMatchObject({ withdrawn: true })
  expect(api.board.writes).toBe(2)
})

test('a request cancelled while its offer is on screen takes nothing', async ({ page, api }) => {
  const id = api.board.link(await register(page, api))
  await open(page, `#/requests/${id}`)
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill('200')
  await press(page, 'راجع قبل الإرسال')
  api.board.beforeApply = api.board.cancel
  await press(page, 'أرسل العرض')
  await expect(page.locator('.toast').filter({ hasText: 'أُلغي الطلب' })).toBeVisible()
  expect(api.board.writes).toBe(0)
  expect(api.board.offerOf(id)).toBeNull()
})
