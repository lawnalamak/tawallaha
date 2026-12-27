/** نسخة الربط الحقيقي أمام خادم وهمي يلتزم بالعقود. لا يختبر خادم تولاها الفعلي. */
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { commandSchema, PROTOCOL_VERSION, type Snapshot } from '../../shared/contracts/personal'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const empty = (): Snapshot => ({
  protocol: PROTOCOL_VERSION,
  revision: 1,
  account: null,
  messages: [],
  requests: [],
  results: [],
  offers: [],
  approvals: [],
  appointments: [],
  reminders: [],
  memory: [],
  notifications: [],
  preferences: { notifyChannel: 'app', mutedTypes: [], memoryEnabled: false },
  sessions: [],
})

/** لكل حساب لقطته ورسائله المستلمة، والجلسة واحدة كما في الكوكي. */
async function server(
  page: Page,
  options: {
    session: string | null
    fail?: number
    hang?: boolean
    linkStatus?: number
    /** يصل رد المساعد بعد هذه المدة، كما يعمل الخادم الحقيقي. */
    replyAfter?: number
  },
) {
  const snapshots = new Map<string, Snapshot>()
  const account = (id: string, extra: object) => {
    let snapshot = snapshots.get(id)
    if (!snapshot) {
      snapshot = { ...empty(), account: { id, verified: true, hasWhatsAppHistory: false, ...extra } }
      snapshots.set(id, snapshot)
    }
    return snapshot
  }
  const state = {
    ...options,
    /** 'ok' | 410 انتهى الرمز */
    codeStatus: 200,
    starts: 0,
    received: [] as { account: string; id: string; text: string }[],
    /** الشبكة مقطوعة: لا يصل الخادم شيء. */
    down: false,
    switchTo(id: string) {
      account(id, { emailMasked: id + '•••@example.com' })
      this.session = id
    },
  }
  if (state.session) account(state.session, { emailMasked: state.session + '•••@example.com' })
  let pending = ''
  await page.addInitScript(() => localStorage.setItem('tw.welcomed', '1'))
  await page.route('**/api/personal/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/personal', '')
    expect(request.headers()['x-tawallaha-client']).toBe('personal')
    if (state.down) return route.abort('internetdisconnected')
    if (path === '/link' && state.linkStatus)
      return route.fulfill({ status: state.linkStatus, json: { error: 'whatsapp_unavailable' } })
    if (path === '/link')
      return route.fulfill({
        json: {
          linkId: 'l1',
          code: 'TW-ABC123',
          waUrl: 'https://wa.me/966530999475?text=TW-ABC123',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      })
    if (path === '/link/l1') {
      state.session = 'wa'
      const snapshot = account('wa', { phoneMasked: '•••• 4567' })
      return route.fulfill({ json: { state: 'verified', account: snapshot.account } })
    }
    if (path === '/auth/email/start') {
      state.starts++
      pending = String(request.postDataJSON().email)[0]
      return route.fulfill({
        json: {
          challengeId: 'c' + state.starts,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          resendAt: new Date(Date.now() + 2000).toISOString(),
        },
      })
    }
    if (path === '/auth/email/verify') {
      if (state.codeStatus !== 200) return route.fulfill({ status: state.codeStatus, json: {} })
      if (request.postDataJSON().code !== '123456')
        return route.fulfill({ status: 400, json: { attemptsLeft: 4 } })
      state.session = pending
      const snapshot = account(pending, { emailMasked: pending + '•••@example.com' })
      return route.fulfill({ json: { account: snapshot.account } })
    }
    if (path === '/session') {
      state.session = null
      return route.fulfill({ status: 204 })
    }
    if (!state.session) return route.fulfill({ status: 401, json: {} })
    const snapshot = snapshots.get(state.session)!
    if (path === '/commands') {
      if (state.hang) return
      if (request.headers()['x-tawallaha-account'] !== state.session)
        return route.fulfill({ status: 409, json: {} })
      if (state.fail) return route.fulfill({ status: state.fail, json: {} })
      const command = commandSchema.parse(request.postDataJSON())
      // كما في العقد: نفس المعرف لا ينفذ مرتين.
      if (command.type === 'message.send' && !snapshot.messages.some((m) => m.id === command.id)) {
        state.received.push({ account: state.session, id: command.id, text: command.text })
        snapshot.revision++
        snapshot.messages.push({
          id: command.id,
          from: 'me',
          at: new Date().toISOString(),
          text: command.text,
          channel: 'app',
          attachments: command.attachments,
          cards: [],
          delivery: 'sent',
        })
        if (state.replyAfter)
          setTimeout(() => {
            snapshot.revision++
            snapshot.messages.push({
              id: 'reply-' + command.id,
              from: 'assistant',
              at: new Date().toISOString(),
              text: 'أبشر، وش المدينة؟',
              channel: 'app',
              replyTo: command.id,
              attachments: [],
              cards: [],
            })
          }, state.replyAfter)
      }
    }
    return route.fulfill({ json: snapshot })
  })
  return state
}

const box = (page: Page) => page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
async function write(page: Page, text: string) {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
}

async function signIn(page: Page, email: string, code = '123456') {
  await page.goto('/#/signin')
  await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(code)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('بلا جلسة: الرسالة تنتظر، ولا تُرسل للحساب إلا بعد تأكيده', async ({ page }) => {
  const api = await server(page, { session: null })
  await page.goto('/')
  await expect(page.getByText('سجّل الدخول لنستلم طلبك')).toBeVisible()
  await expect(page.locator('.demo-banner')).toHaveCount(0)
  await write(page, 'أبي سباك')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await page.locator('.offline').getByRole('button', { name: 'اربط رقم جوالك' }).click()
  await page.getByRole('textbox', { name: /رقم الجوال/ }).fill('0501234567')
  await page.getByRole('button', { name: 'أعطني الرمز' }).click()
  await expect(page.getByRole('link', { name: 'افتح واتساب وأرسل الرمز' })).toBeVisible()
  await expect(page.getByText('محاكاة', { exact: false })).toHaveCount(0)
  await expect(page.locator('.unclaimed')).toContainText('أبي سباك')
  expect(api.received).toHaveLength(0)
  await page.getByRole('button', { name: 'أرسلها بهذا الحساب' }).click()
  await expect.poll(() => api.received.length).toBe(1)
  await page.goto('/#/chat')
  await expect(page.locator('.message.mine')).toHaveCount(1)
  await expect(page.locator('.unclaimed')).toHaveCount(0)
})

test('خطأ مؤقت يبقي الرسالة، والرفض يعرض إعادة المحاولة', async ({ page }) => {
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'أبي نجار')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  api.fail = 422
  await page.reload()
  await expect(page.getByText('لم تُرسل')).toBeVisible()
  api.fail = undefined
  await page.getByRole('button', { name: 'أعد المحاولة' }).click()
  await expect.poll(() => api.received.length).toBe(1)
  await expect(page.getByText('لم تُرسل')).toHaveCount(0)
  await expect(page.locator('.message.mine')).toHaveCount(1)
})

/** يؤخر اكتمال كتابة صندوق الإرسال، كقرص جهاز بطيء. */
const slowDisk = (page: Page, ms: number) =>
  page.addInitScript((ms) => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key)
      if (key === 'outbox') {
        const until = Date.now() + ms
        const hold = () => {
          if (Date.now() < until) this.get('outbox').onsuccess = hold
        }
        hold()
      }
      return request
    }
  }, ms)

test('ما يظهر أنه محفوظ يبقى ولو أعيد تحميل الصفحة فورًا', async ({ page }) => {
  await slowDisk(page, 1500)
  await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'أبي نجار')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await page.reload()
  await expect(page.locator('.message.mine')).toContainText('أبي نجار')
})

test('إغلاق التطبيق أثناء الإرسال لا يترك نسخة في مربع الكتابة فتُرسل مرتين', async ({ page }) => {
  await server(page, { session: 'a', hang: true })
  await page.goto('/#/chat')
  await write(page, 'أبي دهان')
  await expect(page.locator('.message.mine')).toContainText('أبي دهان')
  await expect(box(page)).toHaveValue('')
  await page.reload()
  await expect(page.locator('.message.mine')).toHaveCount(1)
  await expect(box(page)).toHaveValue('')
})

test('دخول البريد: رمز خاطئ ومنتهٍ وإعادة إرسال ثم دخول دون جوال', async ({ page }) => {
  const api = await server(page, { session: null })
  await signIn(page, 'a@example.com', '000000')
  await expect(page.getByText('الرمز غير صحيح. بقي لك 4')).toBeVisible()
  api.codeStatus = 410
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill('123456')
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await expect(page.getByText('انتهى الرمز.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeDisabled()
  api.codeStatus = 200
  await page.getByRole('button', { name: 'أعد إرسال الرمز' }).click()
  await expect.poll(() => api.starts).toBe(2)
  await expect(page.getByRole('button', { name: /إعادة الإرسال بعد/ })).toBeDisabled()
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill('١٢٣٤٥٦')
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  await expect(page.getByText('a•••@example.com')).toBeVisible()
  await expect(page.getByRole('textbox', { name: /رقم الجوال/ })).toHaveCount(0)
})

test('رسالة الحساب المنتهية جلسته لا تظهر ولا تُرسل لحساب آخر', async ({ page }) => {
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'رسالة الحساب الأول')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  api.session = null
  api.fail = undefined
  await page.reload()
  await expect(page.getByText('سجّل الدخول لنستلم طلبك')).toBeVisible()
  await signIn(page, 'b@example.com')
  await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  await page.goto('/#/chat')
  await expect(page.getByText('رسالة الحساب الأول')).toHaveCount(0)
  await expect(page.locator('.unclaimed')).toHaveCount(0)
  await write(page, 'رسالة الحساب الثاني')
  await expect.poll(() => api.received.map((m) => m.account)).toEqual(['b'])
  api.session = null
  await page.reload()
  await signIn(page, 'a@example.com')
  await expect
    .poll(() => api.received.map((m) => m.account + ':' + m.text))
    .toEqual(['b:رسالة الحساب الثاني', 'a:رسالة الحساب الأول'])
})

test('تبدل الجلسة من تبويب آخر: الخادم يرد 409 فلا تصل الرسالة للحساب الجديد', async ({ page }) => {
  const api = await server(page, { session: 'a' })
  await page.goto('/#/chat')
  await expect(box(page)).toBeVisible()
  await expect(page.locator('.offline')).toHaveCount(0)
  // الجلسة صارت للحساب الثاني (تبويب آخر) قبل أن يعرف هذا التبويب.
  api.switchTo('b')
  await write(page, 'خاصة بالأول')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  expect(api.received).toHaveLength(0)
})

test('الخروج يمسح رسائل الحساب ومسودته من الجهاز', async ({ page }) => {
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'تنتظر ثم تمسح')
  await expect(page.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await box(page).fill('مسودة الأول')
  await page.goto('/#/account')
  await page.getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await expect(page).toHaveURL(/#\/welcome/)
  expect(api.session).toBeNull()
  api.fail = undefined
  await signIn(page, 'b@example.com')
  await page.goto('/#/chat')
  await expect(box(page)).toHaveValue('')
  await expect(page.getByText('تنتظر ثم تمسح')).toHaveCount(0)
  await expect(page.locator('.unclaimed')).toHaveCount(0)
  expect(api.received).toHaveLength(0)
})

test('يظهر أن تولاها يجهز الرد، ويصل خلال ثوانٍ دون تحديث يدوي', async ({ page }) => {
  await server(page, { session: 'a', replyAfter: 2500 })
  await page.goto('/#/chat')
  await write(page, 'أبي دهان')
  await expect(page.getByText('تولاها يجهز الرد…')).toBeVisible()
  await expect(page.getByText('أبشر، وش المدينة؟')).toBeVisible({ timeout: 7000 })
  await expect(page.getByText('تولاها يجهز الرد…')).toHaveCount(0)
})

test('ربط الجوال غير المفعّل على الخادم يقال بوضوح', async ({ page }) => {
  await server(page, { session: null, linkStatus: 422 })
  await page.goto('/#/link')
  await page.getByRole('textbox', { name: /رقم الجوال/ }).fill('0501234567')
  await page.getByRole('button', { name: 'أعطني الرمز' }).click()
  await expect(page.getByText('ربط الجوال غير متاح حاليًا')).toBeVisible()
})

/** المتصفح يمنع التخزين (خصوصية صارمة أو وضع مقيّد). */
const blockedStorage = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() {
        throw new DOMException('denied', 'SecurityError')
      },
    }),
  )

/** قرص ممتلئ: الكتابة تُلغى كما يفعل المتصفح. `fill(page, 'blob:')` يقصرها على المرفقات. */
async function quota(page: Page) {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key)
      const full = (window as { full?: string }).full
      if (full !== undefined && String(key).startsWith(full)) this.transaction.abort()
      return request
    }
  })
}
const fill = (page: Page, prefix: string | null = '') =>
  page.evaluate((prefix) => {
    ;(window as { full?: string }).full = prefix ?? undefined
  }, prefix)

const mine = (page: Page, text: string) => page.locator('.message.mine').filter({ hasText: text })
/** هل سيحذر المتصفح قبل إغلاق الصفحة أو تحديثها؟ */
const warnsBeforeLeaving = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
const NOT_SAVED = 'لم تُحفظ على هذا الجهاز'
const SAVED = 'محفوظة، تنتظر الاتصال'

test('التخزين محظور: لا يقال محفوظة، ويبقى النص للنسخ والإعادة مع تحذير', async ({ page }) => {
  await blockedStorage(page)
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => void ((window as { copied?: string }).copied = text)
  })
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'أبي نجار')
  const bubble = mine(page, 'أبي نجار')
  await expect(bubble).toContainText(NOT_SAVED)
  await expect(bubble).not.toContainText(SAVED)
  await expect(page.locator('.unsaved-warning')).toContainText('انسخها قبل إغلاق')
  expect(await warnsBeforeLeaving(page)).toBe(true)
  await bubble.getByRole('button', { name: 'نسخ' }).click()
  expect(await page.evaluate(() => (window as { copied?: string }).copied)).toBe('أبي نجار')

  api.fail = undefined
  await bubble.getByRole('button', { name: 'أعد المحاولة' }).click()
  await expect.poll(() => api.received.length).toBe(1)
  await expect(page.locator('.message.mine')).toHaveCount(1)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
  expect(await warnsBeforeLeaving(page)).toBe(false)
})

test('الخروج مع رسالة غير محفوظة يحذر من ضياعها', async ({ page }) => {
  await blockedStorage(page)
  await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'أبي نجار')
  await expect(mine(page, 'أبي نجار')).toContainText(NOT_SAVED)
  await page.goto('/#/account')
  await page.getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await expect(page.getByRole('dialog')).toContainText('لم تُرسل ولم تُحفظ')
})

test('امتلاء التخزين: المحفوظ يبقى، والجديد يُعلَّم ثم يُحفظ حين تتوفر المساحة', async ({ page }) => {
  await quota(page)
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'الأولى')
  await expect(mine(page, 'الأولى')).toContainText(SAVED)
  expect(await warnsBeforeLeaving(page)).toBe(false)
  await fill(page)
  await write(page, 'الثانية')
  await expect(mine(page, 'الثانية')).toContainText(NOT_SAVED)
  await expect(mine(page, 'الأولى')).toContainText(SAVED)
  expect(await warnsBeforeLeaving(page)).toBe(true)

  await fill(page, null)
  await mine(page, 'الثانية').getByRole('button', { name: 'أعد المحاولة' }).click()
  await expect(mine(page, 'الثانية')).toContainText(SAVED)
  expect(await warnsBeforeLeaving(page)).toBe(false)
  await page.reload()
  await expect(mine(page, 'الثانية')).toContainText(SAVED)
  api.fail = undefined
  await page.reload()
  await expect.poll(() => api.received.map((m) => m.text)).toEqual(['الأولى', 'الثانية'])
  await expect(page.locator('.message.mine')).toHaveCount(2)
})

test('وصلت والقرص ممتلئ: إعادة الفتح لا تكررها', async ({ page }) => {
  await quota(page)
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'مرة واحدة')
  await expect(mine(page, 'مرة واحدة')).toContainText(SAVED)
  await fill(page)
  api.fail = undefined
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => api.received.length).toBe(1)
  await page.reload()
  await expect(mine(page, 'مرة واحدة')).toHaveCount(1)
  await expect(mine(page, 'مرة واحدة')).not.toContainText(SAVED)
})

test('الحذف والقرص ممتلئ: لا تعود الرسالة المحذوفة بعد إعادة الفتح', async ({ page }) => {
  await quota(page)
  await server(page, { session: 'a', fail: 422 })
  await page.goto('/#/chat')
  await write(page, 'تحذف')
  await expect(mine(page, 'تحذف')).toContainText('لم تُرسل')
  await fill(page)
  await mine(page, 'تحذف').getByRole('button', { name: 'حذف' }).click()
  await expect(mine(page, 'تحذف')).toHaveCount(0)
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(page.locator('.offline')).toHaveCount(0)
  await expect(mine(page, 'تحذف')).toHaveCount(0)
})

test('مرفق لم يتسع له القرص: الرسالة لا تعد محفوظة', async ({ page }) => {
  await quota(page)
  await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await expect(box(page)).toBeVisible()
  await fill(page, 'blob:')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
  await write(page, 'هذا المخطط')
  await expect(mine(page, 'هذا المخطط')).toContainText(NOT_SAVED)
  expect(await warnsBeforeLeaving(page)).toBe(true)
})

test('التخزين محظور وحسابان: لا تظهر ولا تُرسل رسالة أحدهما للآخر', async ({ page }) => {
  await blockedStorage(page)
  const api = await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'خاصة بالأول')
  await expect(mine(page, 'خاصة بالأول')).toContainText(NOT_SAVED)
  api.session = null
  api.fail = undefined
  await signIn(page, 'b@example.com')
  await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  await page.goto('/#/chat')
  await expect(page.getByText('خاصة بالأول')).toHaveCount(0)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
  // لا تزال في ذاكرة الصفحة لصاحبها، فالتحذير قبل الإغلاق باق.
  expect(await warnsBeforeLeaving(page)).toBe(true)
  await write(page, 'رسالة الثاني')
  await expect.poll(() => api.received.map((m) => m.account)).toEqual(['b'])
  api.session = null
  await signIn(page, 'a@example.com')
  await expect
    .poll(() => api.received.map((m) => m.account + ':' + m.text))
    .toEqual(['b:رسالة الثاني', 'a:خاصة بالأول'])
})

test('التخزين محظور دون جلسة: نصها للنسخ قبل قرار إرسالها', async ({ page }) => {
  await blockedStorage(page)
  const api = await server(page, { session: null })
  await page.goto('/#/chat')
  await write(page, 'أبي سباك')
  await expect(mine(page, 'أبي سباك')).toContainText(NOT_SAVED)
  await signIn(page, 'b@example.com')
  await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  await page.goto('/#/chat')
  await expect(page.locator('.unclaimed')).toContainText('أبي سباك')
  await expect(page.locator('.unclaimed').getByRole('button', { name: 'نسخ' })).toBeVisible()
  await expect(page.locator('.unsaved-warning')).toBeVisible()
  await page.getByRole('button', { name: 'أرسلها بهذا الحساب' }).click()
  await expect.poll(() => api.received.length).toBe(1)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
})

test('توفرت المساحة: تُحفظ المنتظرة من نفسها ويزول التحذير', async ({ page }) => {
  await quota(page)
  await server(page, { session: 'a', fail: 503 })
  await page.goto('/#/chat')
  await write(page, 'الأولى')
  await expect(mine(page, 'الأولى')).toContainText(SAVED)
  await fill(page)
  await write(page, 'الثانية')
  await expect(mine(page, 'الثانية')).toContainText(NOT_SAVED)
  await fill(page, null)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(mine(page, 'الثانية')).toContainText(SAVED)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
  expect(await warnsBeforeLeaving(page)).toBe(false)
})

/** يقطع الشبكة أو يعيدها كما يراها المتصفح والخادم الوهمي معًا. */
async function network(context: BrowserContext, api: { down: boolean }, up: boolean) {
  api.down = !up
  await context.setOffline(!up)
}
/** يفتح المحادثة بعد أن تعرف الصفحة صاحب الجلسة؛ ما يُكتب قبل ذلك لا يُنسب لأحد. */
async function openSignedIn(page: Page, id: string) {
  await page.goto('/#/account')
  await expect(page.getByText(id + '•••@example.com')).toBeVisible()
  await page.goto('/#/chat')
}
const offlineBanner = (page: Page) => page.locator('.offline[role="status"]')
/** أي عبارة تعد بأن الرسائل على الجهاز، بكل لغة. */
const CLAIMS_SAVED = {
  ar: /محفوظ|نحفظ|على جهازك/,
  en: /saved|stay|kept|on this device/i,
  ur: /محفوظ|آلے پر|ڈیوائس/,
  hi: /सुरक्षित|सहेज|डिवाइस/,
  bn: /সংরক্ষ|ডিভাইস/,
}

test('محظور ثم انقطاع: تنبيه الانقطاع لا يقول «محفوظة» مع تحذير «لم يُحفظ»', async ({
  page,
  context,
}) => {
  await blockedStorage(page)
  const api = await server(page, { session: 'a' })
  await openSignedIn(page, 'a')
  await network(context, api, false)
  await write(page, 'أبي كهربائي')
  await expect(mine(page, 'أبي كهربائي')).toContainText(NOT_SAVED)
  await expect(page.locator('.unsaved-warning')).toBeVisible()
  await expect(offlineBanner(page)).toContainText('أنت غير متصل')
  await expect(offlineBanner(page)).not.toContainText(CLAIMS_SAVED.ar)
  expect(api.received).toHaveLength(0)
  await network(context, api, true)
  await expect.poll(() => api.received.length).toBe(1)
  await expect(offlineBanner(page)).toHaveCount(0)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
})

test('انقطاع مع محفوظة ومؤقتة: كل واحدة بحالتها، وتُرسل كل منهما مرة واحدة', async ({
  page,
  context,
}) => {
  await quota(page)
  const api = await server(page, { session: 'a' })
  await openSignedIn(page, 'a')
  await network(context, api, false)
  await write(page, 'الأولى')
  await expect(mine(page, 'الأولى')).toContainText(SAVED)
  await fill(page)
  await write(page, 'الثانية')
  await expect(mine(page, 'الثانية')).toContainText(NOT_SAVED)
  await expect(mine(page, 'الأولى')).toContainText(SAVED)
  await expect(offlineBanner(page)).not.toContainText(CLAIMS_SAVED.ar)
  await network(context, api, true)
  await expect.poll(() => api.received.map((m) => m.text)).toEqual(['الأولى', 'الثانية'])
  // عودات متتالية للاتصال لا تعيد الإرسال.
  await network(context, api, false)
  await network(context, api, true)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForTimeout(500)
  expect(api.received).toHaveLength(2)
  await expect(page.locator('.message.mine')).toHaveCount(2)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
})

test('انقطاع وحسابان: الثاني لا يرى أثر رسائل الأول، ولكل رسالة إرسال واحد لصاحبها', async ({
  page,
  context,
}) => {
  await quota(page)
  const api = await server(page, { session: 'a' })
  await openSignedIn(page, 'a')
  await network(context, api, false)
  await write(page, 'للأول محفوظة')
  await expect(mine(page, 'للأول محفوظة')).toContainText(SAVED)
  await fill(page)
  await write(page, 'للأول مؤقتة')
  await expect(mine(page, 'للأول مؤقتة')).toContainText(NOT_SAVED)
  await fill(page, null)
  // يعود الاتصال والخادم متعثر، فيبقى ما للأول منتظرًا، ثم يدخل الثاني.
  api.fail = 503
  await network(context, api, true)
  api.session = null
  await signIn(page, 'b@example.com')
  await expect(page.getByRole('heading', { name: 'تم الدخول' })).toBeVisible()
  api.fail = undefined
  await openSignedIn(page, 'b')
  await network(context, api, false)
  await expect(page.getByText(/للأول/)).toHaveCount(0)
  await expect(page.locator('.unsaved-warning')).toHaveCount(0)
  await write(page, 'للثاني')
  await expect(mine(page, 'للثاني')).toContainText(SAVED)
  await network(context, api, true)
  await expect.poll(() => api.received.map((m) => m.account + ':' + m.text)).toEqual(['b:للثاني'])
  api.session = null
  await signIn(page, 'a@example.com')
  await expect
    .poll(() => api.received.map((m) => m.account + ':' + m.text))
    .toEqual(['b:للثاني', 'a:للأول محفوظة', 'a:للأول مؤقتة'])
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForTimeout(500)
  expect(api.received).toHaveLength(3)
})

for (const [lang, claim] of Object.entries(CLAIMS_SAVED))
  test(`تنبيها الانقطاع والدخول لا يعدان بالحفظ (${lang})`, async ({ page, context }) => {
    await page.addInitScript((value) => localStorage.setItem('tw.lang', value), lang)
    await blockedStorage(page)
    const api = await server(page, { session: null })
    await page.goto('/#/chat')
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    const signInBanner = page.locator('div.offline[role="alert"]')
    await expect(signInBanner).toBeVisible()
    await expect(signInBanner).not.toContainText(claim)
    await network(context, api, false)
    await expect(offlineBanner(page)).toBeVisible()
    await expect(offlineBanner(page)).not.toContainText(claim)
  })
