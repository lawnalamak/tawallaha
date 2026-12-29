/**
 * An invited employee signs in with their own number and answers the invitation. The phone step is
 * the real server handler with the WhatsApp side stood in. The server does not offer /team/join
 * yet, so only that route is answered here, by the test.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press } from './helpers'

const PHONE = '966500000021'
const account = {
  name: 'ورشة قائمة',
  city: 'جدة',
  service: 'سباكة',
  receiving: false,
  consentedAt: null,
}
const invite = {
  inviteId: 'inv1',
  businessName: 'برودة الدار',
  role: 'technician',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
}

const test = base.extend<{ api: ApiServer; guard: void }>({
  api: async ({}, use) => {
    const api = await apiServer({ phone: true, codes: true })
    await use(api)
    await api.close()
  },
  guard: [
    async ({ page, context, api }, use) => {
      const outside: string[] = []
      const crashes: string[] = []
      await context.route(
        (url) => !url.href.startsWith(api.url) && url.protocol.startsWith('http'),
        (route) => (outside.push(route.request().url()), route.abort()),
      )
      context.on('weberror', (e) => crashes.push(e.error().message))
      await use()
      expect(crashes).toEqual([])
      expect(outside).toEqual([])
      await noSideScroll(page)
    },
    { auto: true },
  ],
})

type Sent = { body: unknown; key: string }

/** The invitation route. `answers` are the statuses of the posts, in order; the last one stays. */
async function invitations(page: Page, api: ApiServer, list: unknown[], answers: number[] = [204]) {
  const sent: Sent[] = []
  await page.route('**/partner/v1/team/join', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: list })
    sent.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] ?? '' })
    const status = answers[Math.min(sent.length, answers.length) - 1]
    if (status !== 204) return route.fulfill({ status, json: { error: 'x' } })
    const accepted = (request.postDataJSON() as { accept: boolean }).accept
    // Accepting opens a session, as the server would: a real one, made by the real handler.
    const cookie = accepted
      ? await api.api.sessionForVerifiedPhone(PHONE, undefined, account)
      : null
    return route.fulfill({ status, headers: cookie ? { 'set-cookie': cookie } : {} })
  })
  return sent
}

/** A number with no account of its own proves itself. */
async function prove(page: Page, api: ApiServer) {
  await page.goto(`${api.url}/#/login`)
  await page.getByLabel('رقم الجوال').fill('0500000021')
  await press(page, 'أرسل الرمز على واتساب')
  await expect(page.getByRole('heading', { name: 'أدخل الرمز' })).toBeVisible()
  await page.getByLabel('رمز التحقق').fill(api.wa.sent.at(-1)!.code)
  await press(page, 'تأكيد الرمز')
}

const title = (page: Page) => page.getByRole('heading', { name: 'دعوة للانضمام' })
const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'الرئيسية' })
const noAccount = (page: Page) => page.getByText('لا يوجد حساب شريك محفوظ لهذا الرقم')

test('it says who invited and as what, and accepting signs in', async ({ page, api }) => {
  const sent = await invitations(page, api, [invite])
  await prove(page, api)
  await expect(title(page)).toBeVisible()
  await expect(page.getByText('برودة الدار')).toBeVisible()
  await expect(page.getByText('فني تنفيذ')).toBeVisible()
  await expect(noAccount(page)).toHaveCount(0)
  // Nothing is answered until the person presses.
  expect(sent).toEqual([])

  await press(page, 'أقبل الدعوة')
  await expect(home(page)).toBeVisible()
  expect(sent.map((s) => s.body)).toEqual([{ inviteId: 'inv1', accept: true }])
  expect(sent[0].key).not.toBe('')
})

test('declining asks first, sends the refusal and opens nothing', async ({ page, api }) => {
  const sent = await invitations(page, api, [invite])
  await prove(page, api)
  await press(page, 'أرفض')
  expect(sent).toEqual([])
  await press(page, 'تراجع')
  await expect(page.getByRole('button', { name: 'أقبل الدعوة' })).toBeVisible()
  await press(page, 'أرفض')
  await press(page, 'تأكيد الرفض')
  await expect(page.getByText('رفضت الدعوة')).toBeVisible()
  await expect(page.getByRole('button', { name: 'أقبل الدعوة' })).toHaveCount(0)
  expect(sent.map((s) => s.body)).toEqual([{ inviteId: 'inv1', accept: false }])
  await expect(home(page)).toHaveCount(0)
})

test('an answer that did not get through is sent again under the same key', async ({ page, api }) => {
  const sent = await invitations(page, api, [invite], [500, 204])
  await prove(page, api)
  await press(page, 'أقبل الدعوة')
  await expect(page.getByRole('alert')).toContainText('تعذّر الاتصال')
  await expect(home(page)).toHaveCount(0)
  await press(page, 'أقبل الدعوة')
  await expect(home(page)).toBeVisible()
  expect(sent).toHaveLength(2)
  expect(sent[1].key).toBe(sent[0].key)
})

for (const status of [404, 410])
  test(`an invitation that is gone (${status}) says so and cannot be accepted again`, async ({
    page,
    api,
  }) => {
    await invitations(page, api, [invite], [status])
    await prove(page, api)
    await press(page, 'أقبل الدعوة')
    await expect(page.getByText('انتهت هذه الدعوة أو أُلغيت')).toBeVisible()
    await expect(page.getByRole('button', { name: 'أقبل الدعوة' })).toHaveCount(0)
    await expect(home(page)).toHaveCount(0)
  })

test('a lapsed invitation is not offered', async ({ page, api }) => {
  const lapsed = { ...invite, expiresAt: new Date(Date.now() - 1000).toISOString() }
  await invitations(page, api, [lapsed])
  await prove(page, api)
  await expect(noAccount(page)).toBeVisible()
  await expect(title(page)).toHaveCount(0)
})

test('a server without invitations keeps to the usual answer', async ({ page, api }) => {
  await prove(page, api)
  await expect(noAccount(page)).toBeVisible()
  await expect(title(page)).toHaveCount(0)
})
