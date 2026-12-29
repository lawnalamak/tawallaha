/**
 * TA-18: registering and signing in with a code sent on WhatsApp, typed on the same page, in the
 * server build. The WhatsApp side is a stand-in: nothing is sent anywhere.
 */
import { readFile } from 'node:fs/promises'
import { expect, test as base, type Page } from '@playwright/test'
import { apiServer, type ApiServer } from './api-server'
import { noSideScroll, press } from './helpers'

const PHONE = '966500000021'
const OTHER = '966500000022'
/** Tawallaha's own number, written out so the page is held to it and not to its own constant. */
const TAWALLAHA = '966530999475'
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
  await expect(page.getByText('رمز واتساب للرقم')).toContainText(`+${PHONE}`)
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
  expect(card).toContain(`TEL;TYPE=CELL:+${TAWALLAHA}`)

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
  await expect(page.getByText('رموز واتساب غير متاحة حاليًا')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
  await expect(page.getByText(/رمز واتساب للرقم|تم تسليم الرمز/)).toHaveCount(0)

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
  // The button is also disabled while the send is still on its way, so wait for it to arrive.
  await expect.poll(() => api.wa.sent.length).toBe(2)
  await typeCode(page, code(api))
  await expect(home(page)).toBeVisible()
})

test('signing in takes the number and a code; a number with its account is not remade', async ({
  page,
  api,
}) => {
  api.wa.accounts.set(PHONE, account)
  await page.goto(`${api.url}/#/login`)
  await expect(page.getByRole('button', { name: sendButton })).toBeVisible()
  await expect(page.getByLabel('البريد الإلكتروني', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /أرسل أنت رسالة من رقمك/ })).toHaveCount(0)
  await page.getByLabel('رقم الجوال').fill('٠٥٠٠٠٠٠٠٢١')
  expect(api.wa.sent).toHaveLength(0)
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  expect(api.wa.sent).toHaveLength(1)
  expect(api.wa.started).toHaveLength(0)
  await typeCode(page, code(api))
  await expect(home(page)).toBeVisible()
  await expect(welcome(page)).toContainText(account.name)
  await expect(welcome(page)).not.toContainText('حسابك الحالي')
})

test('registering a number that has an account says so and changes nothing', async ({ page, api }) => {
  api.wa.accounts.set(PHONE, account)
  await register(page, api)
  await typeCode(page, code(api))
  await expect(welcome(page)).toContainText('سجّلت الدخول إلى حسابك الحالي، ولم تتغيّر بياناته')
  expect((await workspaceOf(page, api)).business.name).toBe(account.name)
})

test('a number with no account is sent to registration', async ({ page, api }) => {
  await page.goto(`${api.url}/#/login`)
  await page.getByLabel('رقم الجوال').fill('0500000021')
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  await typeCode(page, code(api))
  await expect(page.getByText('لا يوجد حساب شريك محفوظ لهذا الرقم')).toBeVisible()
  await press(page, 'غيّر الرقم')
  await expect(page.getByRole('button', { name: sendButton })).toBeVisible()
})

const stored = (page: Page, key: string) =>
  page.evaluate((k) => sessionStorage.getItem(`tawallaha.partner.${k}`), key)
/** Changes what the tab kept, as a script or a hand in the developer tools could. */
const tamper = (page: Page, key: string, from: string | null) =>
  page.evaluate(
    ([k, value]) => {
      const name = `tawallaha.partner.${k}`
      const kept = JSON.parse(sessionStorage.getItem(name)!)
      if (value === null) delete kept.from
      else kept.from = value
      sessionStorage.setItem(name, JSON.stringify(kept))
    },
    [key, from] as const,
  )
const saveLink = (page: Page) => page.getByRole('link', { name: 'احفظ الرقم' })

test('the card is offered only for Tawallaha’s own number, whatever the tab holds', async ({
  page,
  api,
}) => {
  await register(page, api)
  await typeCode(page, code(api))
  await expect(saveLink(page)).toBeVisible()
  for (const from of ['966500000099', `+${TAWALLAHA}`, '', null]) {
    await tamper(page, 'welcome', from)
    await page.reload()
    await expect(welcome(page)).toContainText('ورشة الرمز')
    await expect(saveLink(page)).toHaveCount(0)
    await expect(page.locator('a[download="tawallaha.vcf"]')).toHaveCount(0)
    await expect(welcome(page)).not.toContainText('احفظ')
  }
  await tamper(page, 'welcome', TAWALLAHA)
  await page.reload()
  await expect(saveLink(page)).toBeVisible()
})

for (const [name, from] of [
  ['another number', '966500000099'],
  ['no number', null],
] as const)
  test(`a waiting step changed to ${name} signs in and offers no card`, async ({ page, api }) => {
    await register(page, api)
    await tamper(page, 'code.register', from)
    await page.reload()
    await typeCode(page, code(api))
    await expect(welcome(page)).toContainText('ورشة الرمز')
    await expect(saveLink(page)).toHaveCount(0)
  })

test('a code sent from another number is not called sent', async ({ page, api }) => {
  api.wa.sentAnswer = (answer) => ({ ...answer, from: '966500000099' })
  await fillRegistration(page, api)
  await permission(page).check()
  await press(page, sendButton)
  await expect(page.getByText('لم نتأكد من إرسال الرمز')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
})

/** A second tab of the same browser, waiting at the code step for another partner's number. */
async function otherTab(first: Page, api: ApiServer) {
  api.wa.accounts.set(OTHER, account)
  const page = await first.context().newPage()
  await page.goto(`${api.url}/#/login`)
  await page.getByLabel('رقم الجوال').fill(`0${OTHER.slice(3)}`)
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
  const sent = api.wa.sent.filter((m) => m.to === OTHER).at(-1)!.code
  return {
    page,
    async signIn() {
      await typeCode(page, sent)
      await expect(home(page)).toBeVisible()
    },
  }
}
const codeFor = (api: ApiServer, phone: string) => api.wa.sent.filter((m) => m.to === phone).at(-1)!.code

async function registerWithEmail(page: Page, api: ApiServer) {
  await fillRegistration(page, api)
  await page.getByLabel(/البريد الإلكتروني \(اختياري\)/).fill('code-owner@demo.example')
  await permission(page).check()
  await press(page, sendButton)
  await expect(codeTitle(page)).toBeVisible()
}

test('another tab signs in before the answer is read: no greeting or email for its account', async ({
  page,
  api,
}) => {
  await registerWithEmail(page, api)
  const second = await otherTab(page, api)
  // The answer reaches the first tab, with its cookie, and only then the other tab signs in.
  await page.route('**/partner/v1/phone/code/verify', async (route) => {
    const response = await route.fetch()
    await second.signIn()
    const headers = response.headers()
    delete headers['set-cookie']
    await route.fulfill({ response, headers })
  })
  await typeCode(page, codeFor(api, PHONE))

  await expect(home(page)).toBeVisible()
  await expect(page.getByText('المتصفح صار على حساب آخر')).toBeVisible()
  await expect(welcome(page)).toHaveCount(0)
  await expect(page.getByText('code-owner@demo.example')).toHaveCount(0)
  expect(await stored(page, 'welcome')).toBeNull()
  const shown = await workspaceOf(page, api)
  expect([shown.business.contacts.whatsapp, shown.loginEmail]).toEqual([OTHER, null])
  expect(api.mailer.sent).toHaveLength(0)
})

for (const when of ['before asking for its code', 'before typing its code'] as const)
  test(`the email is not linked to an account another tab brought, ${when}`, async ({ page, api }) => {
    await registerWithEmail(page, api)
    const second = await otherTab(page, api)
    await typeCode(page, codeFor(api, PHONE))
    await expect(welcome(page)).toContainText('code-owner@demo.example')
    const ask = welcome(page).getByRole('button', { name: 'أرسل رمز التحقق' })
    const typed = when === 'before typing its code'
    if (typed) {
      await ask.click()
      await expect(welcome(page).getByLabel('رمز التحقق')).toBeVisible()
    }
    await second.signIn()
    if (typed) {
      await welcome(page).getByLabel('رمز التحقق').fill(api.mailer.sent.at(-1)!.code)
      await welcome(page).getByRole('button', { name: 'تأكيد الرمز' }).click()
    } else await ask.click()

    await expect(welcome(page)).toHaveCount(0)
    const shown = await workspaceOf(page, api)
    expect([shown.business.contacts.whatsapp, shown.loginEmail]).toEqual([OTHER, null])
    expect(api.mailer.sent).toHaveLength(typed ? 1 : 0)
  })

test('two tabs confirming together never greet one account with the other’s name', async ({
  page,
  api,
}) => {
  await registerWithEmail(page, api)
  const second = await otherTab(page, api)
  await Promise.all([typeCode(page, codeFor(api, PHONE)), typeCode(second.page, codeFor(api, OTHER))])
  for (const [tab, own, foreign] of [
    [page, 'ورشة الرمز', account.name],
    [second.page, account.name, 'ورشة الرمز'],
  ] as const) {
    // Home, or back at the form if the other tab replaced the session before it was read.
    await expect(home(tab).or(tab.getByRole('button', { name: sendButton }))).toBeVisible()
    await expect(codeTitle(tab)).toHaveCount(0)
    for (const text of await welcome(tab).allInnerTexts()) {
      expect(text).toContain(own)
      expect(text).not.toContain(foreign)
    }
  }
  await expect(second.page.getByText('code-owner@demo.example')).toHaveCount(0)
  expect(api.mailer.sent).toHaveLength(0)
})

test('a session gone before it is read: no greeting, and no claim that nothing was opened', async ({
  page,
  context,
  api,
}) => {
  await registerWithEmail(page, api)
  // The code is accepted, and the session is replaced or ended before the page reads it.
  await page.route('**/partner/v1/phone/code/verify', async (route) => {
    const response = await route.fetch()
    await context.clearCookies({ name: 'tw_partner' })
    const headers = response.headers()
    delete headers['set-cookie']
    await route.fulfill({ response, headers })
  })
  await typeCode(page, codeFor(api, PHONE))

  await expect(page.getByText('لم يثبت الدخول في هذا المتصفح')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
  await expect(permission(page)).toBeVisible()
  await expect(page.getByText('الخدمة غير متاحة الآن')).toHaveCount(0)
  await expect(welcome(page)).toHaveCount(0)
  expect(await stored(page, 'welcome')).toBeNull()
  expect(await stored(page, 'code.register')).toBeNull()
  expect(api.mailer.sent).toHaveLength(0)
})

test('the number cannot be changed while its code is being checked', async ({ page, api }) => {
  await register(page, api)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/partner/v1/phone/code/verify', async (route) => {
    await held
    await route.continue()
  })
  await typeCode(page, code(api))
  await expect(page.getByRole('button', { name: 'غيّر الرقم' })).toBeDisabled()
  release()
  await expect(welcome(page)).toContainText('ورشة الرمز')
})

test('a session replaced just after it is read leaves no spent step behind', async ({
  page,
  context,
  api,
}) => {
  await register(page, api)
  await page.route('**/partner/v1/phone/code/verify', async (verify) => {
    let reads = 0
    // The code step reads the session and finds its account; the screen's own read comes too late.
    await page.route('**/partner/v1/session', async (route) => {
      if (++reads === 2) await context.clearCookies({ name: 'tw_partner' })
      await route.continue()
    })
    await verify.continue()
  })
  await typeCode(page, code(api))

  await expect(page.getByText('لم يثبت الدخول في هذا المتصفح')).toBeVisible()
  await expect(codeTitle(page)).toHaveCount(0)
  await expect(permission(page)).toBeVisible()
  await expect(welcome(page)).toHaveCount(0)
})

test('a spent code cannot be sent again while the screen is still opening', async ({ page, api }) => {
  await register(page, api)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/partner/v1/phone/code/verify', async (verify) => {
    let reads = 0
    await page.route('**/partner/v1/session', async (route) => {
      if (++reads === 2) await held
      await route.continue()
    })
    await verify.continue()
  })
  const secondRead = page.waitForRequest((r) => r.url().endsWith('/partner/v1/session'))
  await typeCode(page, code(api))
  await secondRead
  await expect.poll(() => stored(page, 'welcome')).not.toBeNull()
  await expect(page.getByRole('button', { name: 'تأكيد الرمز' })).toBeDisabled()
  release()
  await expect(welcome(page)).toContainText('ورشة الرمز')
  expect(api.wa.verifications).toBe(1)
})

test('a failed receipt shows recovery without resending or claiming delivery', async ({ page, api }) => {
  await page.route('**/partner/v1/phone/code/status', route =>
    route.fulfill({ json: { status: 'failed' } }),
  )
  await register(page, api)
  await expect(page.getByText('تعذّر توصيل الرمز.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تأكيد الرمز' })).toBeDisabled()
  await expect(page.getByText('تم تسليم الرمز', { exact: false })).toHaveCount(0)
  expect(api.wa.sent).toHaveLength(1)
  await press(page, 'غيّر الرقم')
  await expect(permission(page)).toBeVisible()
})

test('a replacement code starts a fresh receipt check even on a reused challenge', async ({ page, api }) => {
  await page.clock.install()
  let blocked = true
  await page.route('**/partner/v1/phone/code/status', route =>
    route.fulfill({ json: blocked ? { status: 'failed', reason: 'service' } : { status: 'delivered' } }),
  )
  await register(page, api)
  await expect(page.getByText(/تعذّر إرسال الرمز من تولاها/)).toBeVisible()
  await page.clock.fastForward('01:01')
  api.clock.ahead += 61_000
  blocked = false
  await page.getByRole('button', { name: /أعد إرسال الرمز/ }).click()
  await expect(page.getByText(/تم تسليم الرمز/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'تأكيد الرمز' })).toBeEnabled()
  expect(api.wa.sent).toHaveLength(2)
})
