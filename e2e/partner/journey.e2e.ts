/**
 * TA-PARTNER-03: from a WhatsApp invitation link to the same request after sign-in, then an offer
 * followed to closure. Server build against the local server; nothing leaves this machine.
 */
import { expect, type Page } from '@playwright/test'
import { DEMO_INVITE, DEMO_INVITE_EXPIRED } from '../../src/portals/partner/data/simulator/gateway'
import { noSideScroll, press, sendOffer, useEmail } from './helpers'
import type { LocalServer } from './local-server'
import { test } from './server-test'

const invite = (server: LocalServer, code = DEMO_INVITE) => `${server.url}/#/invite/${code}`
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const unconfirmed = (page: Page) => page.getByRole('heading', { name: 'لم نتأكد من وصول عرضك' })

async function byEmail(page: Page, server: LocalServer) {
  await useEmail(page)
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.example')
  await press(page, 'أرسل رمز التحقق')
  await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toBeVisible()
  await expect.poll(() => server.codes.length).toBeGreaterThan(0)
  await page.getByLabel('رمز التحقق').fill(server.codes.at(-1)!)
  await press(page, 'تأكيد الرمز')
}

/** Signed in as the first demo partner, on the request behind the invitation. */
async function onRequest(page: Page, server: LocalServer) {
  const id = await server.target(DEMO_INVITE)
  await page.goto(invite(server))
  await byEmail(page, server)
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(page.locator('#next-step')).toBeVisible()
  return id
}

async function review(page: Page, price: string) {
  await press(page, 'أرسل عرضًا')
  await page.getByLabel('السعر', { exact: true }).fill(price)
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })).toBeVisible()
}

test('invitation, email sign-in, the same request, an offer, and on to completion', async ({
  page,
  server,
}) => {
  // This server also carries a job out. It has to say so, or the execution buttons stay hidden.
  server.distribution.offered = true
  server.distribution.capabilities = ['execution']
  const id = await server.target(DEMO_INVITE)
  const request = await server.request('biz_a', id)
  await page.goto(invite(server))
  await expect(page.getByText('سجّل الدخول لتفتح الدعوة')).toBeVisible()
  await expect(page.getByText(request.title)).toHaveCount(0)
  await byEmail(page, server)
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(title(page)).toHaveText(request.title)

  await sendOffer(page, '200')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  await server.customer('biz_a', 'select_offer', id)
  await page.reload()
  await press(page, 'أكّد الموعد')
  await press(page, 'بدأت التنفيذ')
  await press(page, 'انتهيت من العمل')
  await page.getByRole('dialog').getByRole('button', { name: 'انتهيت من العمل', exact: true }).click()
  // The customer can only confirm once the server has the partner's word that it is done.
  await expect(page.locator('#next-step')).toHaveText('بانتظار تأكيد العميل أن العمل اكتمل.')
  await server.customer('biz_a', 'confirm_done', id)
  await page.reload()
  await expect(page.locator('#next-step')).toHaveText('اكتمل الطلب.')

  // The old invitation link keeps working for someone who is already on the request.
  await page.goto(invite(server))
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
})

test('on a server that cannot carry a job out, a chosen offer offers no execution step', async ({
  page,
  server,
}) => {
  const id = await onRequest(page, server)
  await sendOffer(page, '200')
  await server.customer('biz_a', 'select_offer', id)
  await page.reload()
  await expect(page.locator('#next-step')).toBeVisible()
  for (const name of ['أكّد الموعد', 'بدأت التنفيذ', 'انتهيت من العمل'])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
})

test('a lost offer closes the request without a second one', async ({ page, server }) => {
  const id = await onRequest(page, server)
  await sendOffer(page, '200')
  await server.customer('biz_a', 'choose_other', id)
  await page.reload()
  await expect(page.locator('#next-step')).toHaveText('اختار العميل عرضًا آخر.')
  await expect(page.getByRole('button', { name: 'عدّل العرض' })).toHaveCount(0)
})

test('the WhatsApp sign-in link, opened in a new tab, lands on the same request', async ({
  page,
  context,
  server,
}) => {
  const id = await server.target(DEMO_INVITE)
  await page.goto(invite(server))
  await expect(page.getByLabel('رقم الجوال')).toBeVisible()
  const tab = await context.newPage()
  await tab.goto(invite(server))
  await expect(tab.getByLabel('رقم الجوال')).toBeVisible()
  await tab.goto(server.whatsappLink('biz_a'))
  await expect(tab).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(tab.locator('#next-step')).toBeVisible()
  await noSideScroll(tab)
})

test('a destination that is not a portal page is ignored', async ({ page, server }) => {
  await page.goto(server.url)
  await page.evaluate(() =>
    localStorage.setItem(
      'tawallaha.partner.next',
      JSON.stringify({ path: '//evil.example/x', at: Date.now() }),
    ),
  )
  await byEmail(page, server)
  await expect(title(page)).toHaveText('الرئيسية')
})

test('an expired invitation says so and offers nothing to send', async ({ page, server }) => {
  await page.goto(invite(server, DEMO_INVITE_EXPIRED))
  await byEmail(page, server)
  await expect(page.getByText('انتهت مهلة هذه الدعوة')).toBeVisible()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا' })).toHaveCount(0)
  await page.getByRole('link', { name: 'اذهب إلى طلباتك' }).click()
  await expect(title(page)).toHaveText('الطلبات')
})

test('another account sees nothing of the request; the right account then gets it', async ({
  page,
  server,
}) => {
  const id = await server.target(DEMO_INVITE)
  const request = await server.request('biz_a', id)
  await page.goto(server.whatsappLink('biz_b'))
  await expect(title(page)).toHaveText('الرئيسية')
  await page.goto(invite(server))
  await expect(page.getByText('هذه الدعوة ليست لهذا الحساب')).toBeVisible()
  await expect(page.getByText(request.title)).toHaveCount(0)
  await page.goto(`${server.url}/#/requests/${id}`)
  await expect(page.getByText(/غير متاح لهذا الحساب/)).toBeVisible()
  await page.goto(`${server.url}/#/requests/${id}/offer`)
  await expect(page.getByLabel('السعر', { exact: true })).toHaveCount(0)

  await page.goto(invite(server))
  await press(page, 'ادخل بحساب آخر')
  await byEmail(page, server)
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(title(page)).toHaveText(request.title)
})

test('signing out forgets where the last person was', async ({ page, server }) => {
  await onRequest(page, server)
  await page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).click()
  await expect(page.getByRole('heading', { name: 'دخول الشركاء' })).toBeVisible()
  await page.goto(server.whatsappLink('biz_b'))
  await expect(title(page)).toHaveText('الرئيسية')
})

test('a session that times out brings the person back to the request', async ({ page, server }) => {
  const id = await onRequest(page, server)
  server.endSessions()
  await page.reload()
  await byEmail(page, server)
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
})

test('the connection drops after the offer arrived: retrying does not duplicate it', async ({
  page,
  server,
}) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  server.faults.cut = 'after'
  await press(page, 'أرسل العرض')
  await expect(unconfirmed(page)).toBeVisible()
  server.faults.cut = null
  await press(page, 'أعد إرسال العرض نفسه')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  await expect(unconfirmed(page)).toHaveCount(0)
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
})

test('the connection drops before the offer arrives: it survives a reload, sent once', async ({
  page,
  server,
}) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  server.faults.cut = 'before'
  await press(page, 'أرسل العرض')
  await expect(unconfirmed(page)).toBeVisible()
  await page.reload()
  await expect(unconfirmed(page)).toBeVisible()
  // While one attempt is open there is no way to start another offer.
  await page.goto(`${server.url}/#/requests/${id}`)
  await expect(unconfirmed(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'أرسل عرضًا' })).toHaveCount(0)
  server.faults.cut = null
  await press(page, 'أعد إرسال العرض نفسه')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
})

test('after a reload an offer that had arrived is recognised', async ({ page, server }) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  server.faults.cut = 'after'
  await press(page, 'أرسل العرض')
  await expect(unconfirmed(page)).toBeVisible()
  server.faults.cut = null
  await page.goto(`${server.url}/#/requests/${id}`)
  await page.reload()
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  await expect(unconfirmed(page)).toHaveCount(0)
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
})

test('a double tap sends one offer', async ({ page, server }) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  await page.getByRole('button', { name: 'أرسل العرض', exact: true }).dblclick()
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
})

test('the account changes in another tab while an offer is being written', async ({
  page,
  context,
  server,
}) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  const tab = await context.newPage()
  await tab.goto(server.whatsappLink('biz_b'))
  await expect(title(tab)).toHaveText('الرئيسية')
  await press(page, 'أرسل العرض')
  await expect(page.getByRole('status')).toContainText('تغيّر الحساب')
  expect((await server.request('biz_a', id)).offers).toHaveLength(0)
  await page.reload()
  await expect(page.getByText(/غير متاح لهذا الحساب/)).toBeVisible()
})

test('cancelling an unconfirmed attempt brings the offer button back', async ({ page, server }) => {
  const id = await onRequest(page, server)
  await review(page, '200')
  server.faults.cut = 'before'
  await press(page, 'أرسل العرض')
  await expect(unconfirmed(page)).toBeVisible()
  server.faults.cut = null
  await press(page, 'ألغِ المحاولة')
  await expect(unconfirmed(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'راجع قبل الإرسال' })).toBeVisible()
  expect((await server.request('biz_a', id)).offers).toHaveLength(0)
})

const emailBox = (page: Page) => page.getByLabel('البريد الإلكتروني')
const emailPath = (page: Page) => page.getByRole('link', { name: 'البريد الإلكتروني', exact: true })

/**
 * The address changes on the click, the screen follows on `hashchange`. Holding that event back
 * makes a slow device's ordering happen every time: typing lands on the screen being left.
 */
const slowScreenSwitch = (page: Page) =>
  page.addInitScript(() => {
    const add = window.addEventListener.bind(window)
    window.addEventListener = ((type: string, on: (e: Event) => void, options?: boolean) =>
      add(
        type,
        type === 'hashchange' ? (e: Event) => void setTimeout(() => on(e), 300) : on,
        options,
      )) as typeof window.addEventListener
  })

test('the email typed before changing the sign-in method is kept', async ({ page, server }) => {
  await page.goto(`${server.url}/#/login`)
  await emailPath(page).click()
  await emailBox(page).fill('owner@demo.example')
  await page.getByRole('link', {name:'رقم واتساب', exact:true}).click()
  await expect(page.getByLabel('رقم الجوال')).toBeVisible()
  await emailPath(page).click()
  await expect(page.getByRole('heading', { name: 'ادخل ببريدك' })).toBeVisible()
  await expect(emailBox(page)).toHaveValue('owner@demo.example')
})

test('email typed before the screen has switched still asks for a code', async ({ page, server }) => {
  const id = await onRequest(page, server)
  const asked = server.codes.length
  await slowScreenSwitch(page)
  server.endSessions()
  await page.reload()
  await emailPath(page).click()
  await emailBox(page).fill('owner@demo.example')
  await press(page, 'أرسل رمز التحقق')
  await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toBeVisible()
  expect(server.codes).toHaveLength(asked + 1)
  await expect.poll(() => server.codes.length).toBeGreaterThan(0)
  await page.getByLabel('رمز التحقق').fill(server.codes.at(-1)!)
  await press(page, 'تأكيد الرمز')
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(page.locator('#next-step')).toBeVisible()
})

test('after a timeout, another account does not see the request', async ({ page, server }) => {
  await onRequest(page, server)
  const request = (await title(page).textContent())!
  server.endSessions()
  await page.reload()
  await expect(emailPath(page)).toBeVisible()
  await page.goto(server.whatsappLink('biz_b'))
  await expect(page.getByText(/غير متاح لهذا الحساب/).first()).toBeVisible()
  await expect(page.getByText(request)).toHaveCount(0)
})

test('nothing typed at sign-in is left for the next person', async ({ page, server }) => {
  await onRequest(page, server)
  await page.getByRole('button', { name: 'تسجيل الخروج' }).filter({ visible: true }).click()
  await expect(page.getByLabel('رقم الجوال')).toHaveValue('')
  await emailPath(page).click()
  await expect(page.getByRole('heading', { name: 'ادخل ببريدك' })).toBeVisible()
  await expect(emailBox(page)).toHaveValue('')
})
