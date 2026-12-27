/**
 * TA-18: registering and signing in with a code sent on WhatsApp, typed on the same page, in the
 * server build. The WhatsApp side is a stand-in: nothing is sent anywhere.
 */
import { readFile } from 'node:fs/promises'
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

const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'الرئيسية' })
const codeTitle = (page: Page) => page.getByRole('heading', { name: 'أدخل الرمز' })
const sendButton = 'أرسل الرمز على واتساب'
const permission = (page: Page) => page.getByLabel(/أوافق أن ترسل تولاها رمز التحقق/)
const welcome = (page: Page) => page.getByRole('region', { name: /^أهلًا بك/ })
const workspaceOf = async (page: Page, api: ApiServer) =>
  (await page.request.get(`${api.url}/partner/v1/workspace`)).json()

async function fillRegistration(page: Page, api: ApiServer, phone = '0500000021') {
  await page.goto(`${api.url}/#/register`)
  await expect(permission(page)).toBeVisible()
  await page.getByLabel('اسم النشاط').fill('ورشة الرمز')
  await page.getByLabel('المدينة').fill('الرياض')
  await page.getByLabel('الخدمة أو المنتج الأساسي').fill('تكييف')
  await page.getByLabel('رقم الجوال').fill(phone)
  await page.getByLabel(/أوافق على حفظ بيانات نشاطي/).check()
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel('رمز التحقق').fill(code)
  await press(page, 'تأكيد الرمز')
}
const code = (api: ApiServer) => api.wa.sent.at(-1)!.code
const wrong = (right: string) => (right === '000000' ? '111111' : '000000')

async function register(page: Page, api: ApiServer) {
  await fillRegistration(page, api)
  await permission(page).check()
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
}

test('a partner registers with its number on one page, without sending any message', async ({
  page,
  api,
}) => {
  await register(page, api)
  await expect(page.getByText('أرسلنا رمزًا على واتساب إلى')).toContainText(`+${PHONE}`)
  await expect(page.getByRole('link', { name: 'افتح واتساب' })).toHaveCount(0)
  expect(api.wa.started).toHaveLength(0)

  await typeCode(page, wrong(code(api)))
  await expect(page.getByText('الرمز غير صحيح.')).toBeVisible()
  // The step survives a reload, as after leaving to read the message; the code is never kept.
  await page.reload()
  await expect(codeTitle(page)).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(code(api))

  await typeCode(page, code(api))
  await expect(home(page)).toBeVisible()
  await expect(welcome(page)).toContainText('ورشة الرمز')
  const shown = await workspaceOf(page, api)
  expect([shown.business.contacts.whatsapp, shown.loginEmail]).toEqual([PHONE, null])

  const download = page.waitForEvent('download')
  await welcome(page).getByRole('link', { name: 'احفظ الرقم' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('tawallaha.vcf')
  const card = await readFile(await file.path(), 'utf8')
  expect(card).toContain('FN:تولاها')
  expect(card).toContain('TEL;TYPE=CELL:+966500009999')

  await welcome(page).getByRole('button', { name: 'تم' }).click()
  await expect(welcome(page)).toHaveCount(0)
  await page.reload()
  await expect(home(page)).toBeVisible()
  await expect(welcome(page)).toHaveCount(0)
})

test('an email given at registration signs in only after its own code', async ({ page, api }) => {
  await fillRegistration(page, api)
  await page.getByLabel(/البريد الإلكتروني \(اختياري\)/).fill('code-owner@demo.example')
  await permission(page).check()
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  await typeCode(page, code(api))
  await expect(welcome(page)).toContainText('code-owner@demo.example')
  expect((await workspaceOf(page, api)).loginEmail).toBeNull()
  expect(api.mailer.sent).toHaveLength(0)

  await welcome(page).getByRole('button', { name: 'أرسل رمز التحقق' }).click()
  await expect(welcome(page).getByLabel('رمز التحقق')).toBeVisible()
  await welcome(page).getByLabel('رمز التحقق').fill(api.mailer.sent.at(-1)!.code)
  await welcome(page).getByRole('button', { name: 'تأكيد الرمز' }).click()
  await expect(welcome(page)).toContainText('رُبط البريد')
  expect((await workspaceOf(page, api)).loginEmail).toBe('code-owner@demo.example')
})

test('nothing is sent without permission, and nothing is claimed when sending is off', async ({
  page,
  api,
}) => {
  await fillRegistration(page, api)
  await press(page, sendButton)
  await expect(page.getByRole('alert').filter({ hasText: 'هذا الحقل مطلوب' })).toBeVisible()
  expect(api.wa.asked).toHaveLength(0)

  api.wa.disabled = true
  await permission(page).check()
  await press(page, sendButton)
  await expect(page.getByText('إرسال الرمز على واتساب غير مفعّل حاليًا')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
  await expect(page.getByText('أرسلنا رمزًا')).toHaveCount(0)

  api.wa.disabled = false
  api.wa.lost = true
  await press(page, sendButton)
  await expect(page.getByText('لم نتأكد من إرسال الرمز')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
  api.wa.lost = false
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  expect(api.wa.sent).toHaveLength(1)
})

test('the code is resent on the same page after a minute', async ({ page, api }) => {
  await page.clock.install()
  await register(page, api)
  const resend = page.getByRole('button', { name: /أعد إرسال الرمز/ })
  await expect(resend).toBeDisabled()

  await page.clock.fastForward('01:01')
  api.clock.ahead += 61_000
  await resend.click()
  await expect(resend).toBeDisabled()
  expect(api.wa.sent).toHaveLength(2)
  await typeCode(page, code(api))
  await expect(home(page)).toBeVisible()
})

test('signing in takes the number and a code; a number with its account is not remade', async ({
  page,
  api,
}) => {
  api.wa.accounts.set(PHONE, account)
  await page.goto(`${api.url}/#/login`)
  await expect(permission(page)).toBeVisible()
  await expect(page.getByLabel('البريد الإلكتروني', { exact: true })).toHaveCount(0)
  // The message the partner sends itself is still offered.
  await expect(page.getByRole('button', { name: /أرسل أنت رسالة من رقمك/ })).toBeVisible()
  await page.getByLabel('رقم الجوال').fill('0500000021')
  await permission(page).check()
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  await typeCode(page, code(api))
  await expect(home(page)).toBeVisible()
  await expect(welcome(page)).toContainText(account.name)
  await expect(welcome(page)).not.toContainText('ولم نغيّر بياناته')
})

test('registering a number that has an account says so and changes nothing', async ({ page, api }) => {
  api.wa.accounts.set(PHONE, account)
  await register(page, api)
  await typeCode(page, code(api))
  await expect(welcome(page)).toContainText('ولم نغيّر بياناته')
  expect((await workspaceOf(page, api)).business.name).toBe(account.name)
})

test('a number with no account is sent to registration', async ({ page, api }) => {
  await page.goto(`${api.url}/#/login`)
  await expect(permission(page)).toBeVisible()
  await page.getByLabel('رقم الجوال').fill('0500000021')
  await permission(page).check()
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  await typeCode(page, code(api))
  await expect(page.getByText('لا يوجد حساب شريك محفوظ لهذا الرقم')).toBeVisible()
  await press(page, 'غيّر الرقم')
  await expect(permission(page)).toBeVisible()
})
