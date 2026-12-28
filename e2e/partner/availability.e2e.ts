/**
 * TA-PARTNER-11: the partner's way in when a code cannot be sent by email, and when it can. Server
 * build against the local server, under the release host's headers. Nothing leaves this machine:
 * the WhatsApp verification page is answered here.
 */
import { expect, type Page, type Route } from '@playwright/test'
import { DEMO_INVITE } from '../../src/portals/partner/data/simulator/gateway'
import { noSideScroll, press, sendOffer, useEmail } from './helpers'
import { test } from './server-test'

const AVAILABILITY = '**/partner/v1/availability'
const ENTRY = 'https://tawallaha-wa-pilot.lawnalamak.workers.dev/partners/access'
const unavailable = (page: Page) => page.getByText('التحقق بالبريد غير متاح حاليًا')
const emailBox = (page: Page) => page.getByLabel('البريد الإلكتروني', { exact: true })
const byEmailLink = (page: Page) => page.getByRole('link', { name: 'البريد الإلكتروني', exact: true })
const byPhoneLink = (page: Page) =>
  page.locator('main section').getByRole('link', { name: 'رقم واتساب', exact: true })
const panel = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true })

/** What reaches the WhatsApp verification page, as the real one would read it. */
async function entryPage(page: Page) {
  const posts: { origin: string | undefined; form: Record<string, string> }[] = []
  await page.context().route(ENTRY, async (route) => {
    const request = route.request()
    posts.push({
      origin: (await request.allHeaders()).origin,
      form: Object.fromEntries(new URLSearchParams(request.postData() ?? '')),
    })
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p>أرسلنا رابط الدخول</p>' })
  })
  return posts
}

const answers: [string, (route: Route) => unknown][] = [
  ['says no', (r) => r.fulfill({ json: { email: false } })],
  ['says something else', (r) => r.fulfill({ json: { email: 'yes' } })],
  ['answers 503', (r) => r.fulfill({ status: 503, json: { email: true } })],
  ['is not there', (r) => r.fulfill({ status: 404, body: 'x' })],
  ['is not JSON', (r) => r.fulfill({ contentType: 'text/html', body: '<p>' })],
  ['cannot be reached', (r) => r.abort()],
]

for (const [name, answer] of answers) {
  test(`when the availability check ${name}, no code is asked for`, async ({ page, server }) => {
    await page.route(AVAILABILITY, answer)
    for (const tab of ['login', 'register']) {
      await page.goto(`${server.url}/#/${tab}/email`)
      await expect(unavailable(page)).toBeVisible()
      await expect(emailBox(page)).toHaveCount(0)
      await expect(byPhoneLink(page)).toBeVisible()
    }
    expect(server.codes).toEqual([])
  })
}

test('a check that never answers gives up and offers WhatsApp', async ({ page, server }) => {
  await page.clock.install()
  await page.route(AVAILABILITY, () => {})
  await page.goto(`${server.url}/#/login/email`)
  await expect(page.getByText('نتحقق من توفر البريد')).toBeVisible()
  await page.clock.runFor(6000)
  await expect(unavailable(page)).toBeVisible()
  await expect(byPhoneLink(page)).toBeVisible()
})

test('email unavailable: the invitation is finished through WhatsApp', async ({
  page,
  context,
  server,
}) => {
  server.mail.ready = false
  const posts = await entryPage(page)
  const id = await server.target(DEMO_INVITE)
  await page.goto(`${server.url}/#/invite/${DEMO_INVITE}`)
  await byEmailLink(page).click()
  await expect(unavailable(page)).toBeVisible()

  await byPhoneLink(page).click()
  await page.getByLabel('رقم الجوال').fill('0500000001')
  await page.getByLabel(/البريد الإلكتروني.*اختياري/).fill('owner@demo.example')
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByText('أرسلنا رابط الدخول')).toBeVisible()
  // The verification page refuses a post that does not say which site it came from.
  expect(posts).toEqual([
    {
      origin: server.url,
      form: { phone: '0500000001', email: 'owner@demo.example', mode: 'login' },
    },
  ])

  const tab = await context.newPage()
  await tab.goto(server.whatsappLink('biz_a'))
  await expect(tab).toHaveURL(`${server.url}/#/requests/${id}`)
  await sendOffer(tab, '200')
  await expect(tab.locator('#next-step')).toContainText('بانتظار اختيار العميل')
  expect((await server.request('biz_a', id)).offers).toHaveLength(1)
  expect(server.codes).toEqual([])
  await noSideScroll(tab)
})

test('email unavailable: a new partner registers through WhatsApp', async ({ page, server }) => {
  server.mail.ready = false
  const posts = await entryPage(page)
  await page.goto(`${server.url}/#/register/email`)
  await expect(panel(page, 'تسجيل شريك جديد')).toBeVisible()
  await byPhoneLink(page).click()
  await expect(panel(page, 'سجّل نشاطك')).toBeVisible()
  await press(page, 'التسجيل برقم الجوال دون بريد إلكتروني')
  await page.getByLabel('اسم النشاط').fill('ورشة الواتساب')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('نجارة')
  await page.getByLabel('رقم الجوال').fill('0500000009')
  await expect(page.getByLabel(/البريد الإلكتروني.*اختياري/)).toBeVisible()
  await page.getByRole('checkbox').check()
  await press(page, 'أنشئ الحساب وتحقق')
  await expect(page.getByText('أرسلنا رابط الدخول')).toBeVisible()
  expect(posts).toEqual([
    {
      origin: server.url,
      form: {
        name: 'ورشة الواتساب',
        city: 'الرياض',
        service: 'نجارة',
        phone: '0500000009',
        mode: 'join',
        save: 'yes',
      },
    },
  ])
})

test('fallback login accepts a phone alone but validates a supplied email', async ({ page, server }) => {
  const posts = await entryPage(page)
  await page.route('**/partner/v1/phone/availability', (r) => r.fulfill({ json: { enabled: false } }))
  await page.goto(`${server.url}/#/login`)
  await page.getByLabel('رقم الجوال').fill('0500000009')
  const email = page.getByLabel(/البريد الإلكتروني.*اختياري/)
  await email.fill('not-an-address')
  await press(page, 'تحقق عبر واتساب')
  await expect(email).toHaveAttribute('aria-invalid', 'true')
  expect(posts).toEqual([])
  await email.fill('')
  await press(page, 'تحقق عبر واتساب')
  await expect(page.getByText('أرسلنا رابط الدخول')).toBeVisible()
  expect(posts).toEqual([{ origin: server.url, form: { phone: '0500000009', mode: 'login' } }])
  expect(server.codes).toEqual([])
})

test('email login still requires an address and sends a code only after validation', async ({
  page,
  server,
}) => {
  await page.goto(`${server.url}/#/login/email`)
  await expect(emailBox(page)).toBeVisible()
  await expect(page.getByLabel('رقم الجوال')).toHaveCount(0)
  await press(page, 'أرسل رمز التحقق')
  await expect(emailBox(page)).toHaveAttribute('aria-invalid', 'true')
  expect(server.codes).toEqual([])
  await emailBox(page).fill('owner@demo.example')
  await press(page, 'أرسل رمز التحقق')
  await expect.poll(() => server.codes.length).toBe(1)
  await expect(page.getByLabel('رمز التحقق')).toBeVisible()
})

test('email available: registration and sign-in are told apart', async ({ page, server }) => {
  await page.goto(`${server.url}/#/register/email`)
  await expect(panel(page, 'سجّل نشاطك ببريدك')).toBeVisible()
  await expect(panel(page, 'ادخل ببريدك')).toHaveCount(0)
  await page.getByRole('link', { name: 'دخول', exact: true }).click()
  await expect(panel(page, 'ادخل ببريدك')).toBeVisible()
  await expect(panel(page, 'سجّل نشاطك ببريدك')).toHaveCount(0)
  await expect(unavailable(page)).toHaveCount(0)
})

test('email available: a code signs in and reaches the invited request', async ({ page, server }) => {
  const id = await server.target(DEMO_INVITE)
  await page.goto(`${server.url}/#/invite/${DEMO_INVITE}`)
  await useEmail(page)
  await emailBox(page).fill('owner@demo.example')
  await press(page, 'أرسل رمز التحقق')
  await expect.poll(() => server.codes.length).toBeGreaterThan(0)
  await page.getByLabel('رمز التحقق').fill(server.codes.at(-1)!)
  await press(page, 'تأكيد الرمز')
  await expect(page).toHaveURL(`${server.url}/#/requests/${id}`)
  await expect(page.locator('#next-step')).toBeVisible()
})

test('the privacy link is the official notice, before and after sign-in', async ({ page, server }) => {
  const official = 'https://tawallaha.com/privacy'
  const link = page.getByRole('link', { name: 'سياسة الخصوصية' })
  await page.goto(`${server.url}/#/login`)
  await expect(link).toHaveAttribute('href', official)
  await page.goto(server.whatsappLink('biz_a'))
  await page.goto(`${server.url}/#/business/settings`)
  await expect(link).toHaveAttribute('href', official)
})

test('no duration is asked for or shown where the customer never receives it', async ({
  page,
  server,
}) => {
  const id = await server.target(DEMO_INVITE)
  await page.goto(server.whatsappLink('biz_a'))
  await page.goto(`${server.url}/#/requests/${id}`)
  await press(page, 'أرسل عرضًا')
  await expect(page.getByLabel('السعر', { exact: true })).toBeVisible()
  await expect(page.getByLabel(/المدة/)).toHaveCount(0)
  await page.getByLabel('السعر', { exact: true }).fill('200')
  await press(page, 'راجع قبل الإرسال')
  await expect(page.getByRole('heading', { name: 'هكذا سيصل عرضك للعميل' })).toBeVisible()
  await expect(page.getByText(/المدة/)).toHaveCount(0)
  await press(page, 'أرسل العرض')
  await expect(page.locator('#next-step')).toContainText('بانتظار اختيار العميل')
})

test('a check left behind by switching method does not report email as unavailable', async ({
  page,
  server,
}) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let asked = 0
  await page.route(AVAILABILITY, async (route) => {
    if (++asked > 1) await held
    else return
    await route.fulfill({ json: { email: true } })
  })
  await page.goto(`${server.url}/#/login/email`)
  await expect(page.getByText('نتحقق من توفر البريد')).toBeVisible()
  await page.locator('nav.methods').getByRole('link', { name: 'رقم واتساب' }).click()
  await expect(page.getByLabel('رقم الجوال')).toBeVisible()
  await byEmailLink(page).click()
  await expect(page.getByText('نتحقق من توفر البريد')).toBeVisible()
  await expect(unavailable(page)).toHaveCount(0)
  release()
  await expect(panel(page, 'ادخل ببريدك')).toBeVisible()
})
