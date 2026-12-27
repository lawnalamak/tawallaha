/**
 * رحلة العروض على بناء الإنتاج أمام خادم وهمي يؤخر الردود ويعكس ترتيبها.
 * خادم تولاها الفعلي لا ينشئ عروضًا بعد، فلا يختبر هذا الملف شبكة مزودين حقيقية.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import {
  commandSchema,
  offerVersion,
  PROTOCOL_VERSION,
  snapshotSchema,
  type Command,
  type Offer,
  type Snapshot,
} from '../../shared/contracts/personal'

test.use({ baseURL: 'http://127.0.0.1:4322' })

const AT = '2027-01-10T08:00:00.000Z'
const offer = (id: string, name: string, price: number, extra: Partial<Offer> = {}): Offer => ({
  id,
  requestId: 'r1',
  provider: { name, verified: false },
  price,
  currency: 'SAR',
  priceKind: 'total',
  fees: [],
  included: [],
  excluded: [],
  receivedAt: AT,
  state: 'active',
  saved: false,
  ...extra,
})

function account(id: string, offers: Offer[]): Snapshot {
  return snapshotSchema.parse({
    protocol: PROTOCOL_VERSION,
    revision: 1,
    account: { id, emailMasked: id + '•••@example.com', verified: true },
    messages: [],
    requests: offers.length
      ? [
          {
            id: 'r1',
            ref: 'TW-1',
            title: 'مكيف ' + id,
            detail: 'المكيف خربان ' + id,
            status: 'offers',
            channel: 'app',
            createdAt: AT,
            updatedAt: AT,
            events: [],
          },
        ]
      : [],
    results: [],
    offers,
    approvals: [],
    appointments: [],
    reminders: [],
    memory: [],
    notifications: [],
    preferences: { notifyChannel: 'app', mutedTypes: [], memoryEnabled: false },
    sessions: [],
  })
}

async function server(page: Page) {
  const snapshots: Record<string, Snapshot> = {
    a: account('a', [offer('o1', 'مزود أ', 280), offer('o2', 'مزود ب', 350)]),
    b: account('b', []),
  }
  type Held = { path: string; release: () => Promise<void> }
  const state = {
    session: 'a' as string | null,
    /** عدد الطلبات القادمة لهذا المسار التي تُحجز بردها كما كان وقت وصولها. */
    hold: {} as Record<string, number>,
    held: [] as Held[],
    commands: [] as Command[],
    /** رمز يرد به على الأمر القادم دون تنفيذه. */
    refuse: 0,
    get a() {
      return snapshots.a
    },
    /** تغيير على الخادم لم يبلغ التطبيق بعد. */
    change(edit: (snapshot: Snapshot) => void) {
      edit(snapshots.a)
      snapshots.a.revision++
    },
    price(price: number) {
      this.change((s) => void (s.offers[0].price = price))
    },
  }
  const reply = async (route: Route, path: string, status: number, body: unknown) => {
    const json = structuredClone(body) as object
    const release = () => route.fulfill({ status, json }).catch(() => {})
    if (!state.hold[path]) return release()
    state.hold[path]--
    state.held.push({ path, release })
  }
  await page.addInitScript(() => localStorage.setItem('tw.welcomed', '1'))
  await page.route('**/api/personal/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/personal', '')
    if (!state.session) return reply(route, path, 401, {})
    const snapshot = snapshots[state.session]
    if (path !== '/commands') return reply(route, path, 200, snapshot)
    if (request.headers()['x-tawallaha-account'] !== state.session) return reply(route, path, 409, {})
    if (state.refuse) return reply(route, path, state.refuse, {})
    const command = commandSchema.parse(request.postDataJSON())
    state.commands.push(command)
    // قاعدة الخادم الحقيقي: لا يُنفَّذ على عرض غير الذي رآه المستخدم.
    const stale = (id: string | undefined, seen: string | undefined) => {
      const current = snapshot.offers.find((o) => o.id === id)
      return !current || current.state !== 'active' || offerVersion(current) !== seen
    }
    if (command.type === 'offer.action') {
      if (stale(command.offerId, command.seen)) return reply(route, path, 400, { error: 'changed' })
    }
    if (command.type === 'approval.decide') {
      const approval = snapshot.approvals.find((a) => a.id === command.approvalId)!
      if (command.approve && stale(approval.offerId, approval.offerVersion))
        return reply(route, path, 400, { error: 'changed' })
      approval.state = command.approve ? 'approved' : 'declined'
      snapshot.revision++
    }
    if (command.type === 'offer.save') {
      snapshot.offers.find((o) => o.id === command.offerId)!.saved = command.saved
      snapshot.revision++
    }
    return reply(route, path, 200, snapshot)
  })
  return state
}

/** يطلب التطبيق لقطة جديدة كما يفعل عند عودة الشبكة. */
const refresh = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))
const held = async (api: Awaited<ReturnType<typeof server>>, count: number) =>
  expect.poll(() => api.held.length).toBe(count)

const total = (page: Page, price: number) =>
  page.locator('.compare .total', { hasText: new RegExp('(^|\\D)' + price + '(\\D|$)') })
const choose = (page: Page) => page.getByRole('button', { name: 'اختر هذا العرض' })
const CHANGED = 'تغيّر هذا العرض أو لم يعد متاحًا'

async function compare(page: Page) {
  await page.goto('/#/requests/r1/compare')
  await expect(total(page, 280)).toBeVisible()
}

function approve(s: Snapshot) {
  s.approvals.push({
    id: 'p1',
    requestId: 'r1',
    offerId: 'o1',
    offerVersion: offerVersion(s.offers[0]),
    action: 'book',
    summary: 'تأكيد الحجز مع مزود أ بمبلغ 280 ر.س.',
    shares: ['اسمك الأول'],
    createdAt: AT,
    state: 'pending',
  })
}

test('تحديثان متأخران يصلان بترتيب معكوس: يبقى الأحدث', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  api.hold['/snapshot'] = 2
  api.price(300)
  await refresh(page)
  await held(api, 1)
  api.price(320)
  await refresh(page)
  await held(api, 2)
  await api.held[1].release()
  await expect(total(page, 320)).toBeVisible()
  await api.held[0].release()
  await page.waitForTimeout(300)
  await expect(total(page, 320)).toBeVisible()
  await expect(total(page, 300)).toHaveCount(0)
})

test('الأقدم يصل وحده والأحدث ما زال معلقًا: لا يُهمل الأقدم', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  api.hold['/snapshot'] = 2
  api.price(300)
  await refresh(page)
  await held(api, 1)
  api.price(320)
  await refresh(page)
  await held(api, 2)
  await api.held[0].release()
  await expect(total(page, 300)).toBeVisible()
  await api.held[1].release()
  await expect(total(page, 320)).toBeVisible()
})

test('رد أمر متأخر أقدم من تحديث وصل بعده لا يعيد العرض القديم', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  api.hold['/commands'] = 1
  await page.getByRole('button', { name: 'احفظ العرض' }).first().click()
  await held(api, 1)
  api.change((s) => void (s.offers[0].state = 'withdrawn'))
  await refresh(page)
  await expect(choose(page)).toHaveCount(1)
  await api.held[0].release()
  await page.waitForTimeout(300)
  await expect(choose(page)).toHaveCount(1)
  await expect(page.locator('.compare th', { hasText: 'مزود أ' })).toContainText('مسحوب')
})

for (const [name, lose] of [
  ['دخل حساب آخر', 'b'],
  ['انتهت الجلسة', null],
] as const)
  test(`رد أمر متأخر للحساب السابق لا يظهر بعد أن ${name}`, async ({ page }) => {
    const api = await server(page)
    await compare(page)
    api.hold['/commands'] = 1
    await page.getByRole('button', { name: 'احفظ العرض' }).first().click()
    await held(api, 1)
    api.session = lose
    await refresh(page)
    await expect(page.getByText('مزود أ')).toHaveCount(0)
    await api.held[0].release()
    await page.waitForTimeout(500)
    await expect(page.getByText('مزود أ')).toHaveCount(0)
    await page.goto('/#/requests')
    await expect(page.getByText('مكيف a')).toHaveCount(0)
  })

test('لقطة متأخرة للحساب السابق لا تعيده بعد أن رفض الخادم أمرًا لتبدل الحساب', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  api.hold['/snapshot'] = 1
  await refresh(page)
  await held(api, 1)
  api.session = 'b'
  api.hold['/snapshot'] = 1
  await page.getByRole('button', { name: 'احفظ العرض' }).first().click()
  await held(api, 2)
  await api.held[0].release()
  await page.waitForTimeout(500)
  await expect(page.getByText('مزود أ')).toHaveCount(0)
})

test('سُحب العرض أثناء عرض التفاصيل: لا موافقة عليه ولا يظهر كأنه قائم', async ({ page }) => {
  const api = await server(page)
  api.change(approve)
  await page.goto('/#/requests/r1')
  await expect(page.getByRole('button', { name: 'أوافق' })).toBeVisible()
  api.change((s) => void (s.offers[0].state = 'withdrawn'))
  await refresh(page)
  await expect(page.locator('.approval')).toContainText(CHANGED)
  await expect(page.getByRole('button', { name: 'أوافق' })).toHaveCount(0)
  await expect(page.locator('.offers-summary li').first()).toContainText('مسحوب')
  // الرفض يبقى متاحًا ليزول الطلب المعلق.
  await page.locator('.approval').getByRole('button', { name: 'لا', exact: true }).click()
  await expect.poll(() => api.commands.length).toBe(1)
})

test('تغيّر السعر على الخادم قبل أن يبلغ التطبيق: لا يُنفَّذ، ويظهر الجديد حالًا', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  api.price(350)
  await choose(page).first().click()
  await expect(page.locator('.toast')).toContainText('تغيّر')
  await expect(total(page, 350).first()).toBeVisible()
  await expect(total(page, 280)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('تغيّر السعر قبل الموافقة: الموافقة القديمة لا تُنفَّذ وتُعلَّم', async ({ page }) => {
  const api = await server(page)
  api.change(approve)
  await page.goto('/#/requests/r1')
  await expect(page.getByRole('button', { name: 'أوافق' })).toBeVisible()
  api.price(350)
  await page.getByRole('button', { name: 'أوافق' }).click()
  await expect(page.locator('.approval')).toContainText(CHANGED)
  await expect(page.getByRole('button', { name: 'أوافق' })).toHaveCount(0)
  expect(api.a.approvals[0].state).toBe('pending')
})

for (const [name, edit] of [
  ['تغير سعره', (s: Snapshot) => void (s.offers[0].price = 350)],
  ['سُحب', (s: Snapshot) => void (s.offers[0].state = 'withdrawn')],
] as const)
  test(`نافذة طلب التخفيض لا ترسل على عرض ${name} وهي مفتوحة`, async ({ page }) => {
    const api = await server(page)
    await compare(page)
    await page.getByRole('button', { name: 'اطلب تخفيض' }).first().click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('input').fill('200')
    api.change(edit)
    await refresh(page)
    await expect(sheet).toContainText(CHANGED)
    await expect(sheet.getByRole('button', { name: 'اطلبه' })).toHaveCount(0)
    expect(api.commands).toHaveLength(0)
  })

test('انتهت صلاحية العرض والصفحة مفتوحة: لا يبقى قابلًا للاختيار', async ({ page }) => {
  const api = await server(page)
  api.change((s) => {
    s.offers[0].validUntil = new Date(Date.now() + 4000).toISOString()
    approve(s)
  })
  await compare(page)
  await expect(choose(page)).toHaveCount(2)
  await expect(choose(page)).toHaveCount(1, { timeout: 8000 })
  await expect(page.locator('.compare th', { hasText: 'مزود أ' })).toContainText('انتهى العرض')
  await expect(page.getByRole('button', { name: 'أوافق' })).toHaveCount(0)
})

test('بعد تبديل الحساب لا تبقى نافذة ولا عرض من السابق', async ({ page }) => {
  const api = await server(page)
  await compare(page)
  await page.getByRole('button', { name: 'اطلب تخفيض' }).first().click()
  api.session = 'b'
  await refresh(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('مزود أ')).toHaveCount(0)
  await expect(page.locator('.compare')).toHaveCount(0)
})

test('رفض متأخر لرسالة الحساب السابق لا يُنهي عرض من دخل بعده', async ({ page }) => {
  const api = await server(page)
  await page.goto('/#/chat')
  await expect(page.getByRole('textbox')).toBeVisible()
  await refresh(page)
  api.refuse = 401
  api.hold['/commands'] = 1
  await page.getByRole('textbox').fill('رسالة لصاحب الحساب الأول')
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await held(api, 1)
  api.session = 'b'
  api.refuse = 0
  await refresh(page)
  await expect(page.getByText('رسالة لصاحب الحساب الأول')).toHaveCount(0)
  await api.held[0].release()
  await page.waitForTimeout(500)
  await expect(page.getByText('سجّل الدخول', { exact: false })).toHaveCount(0)
  await expect(page.getByText('رسالة لصاحب الحساب الأول')).toHaveCount(0)
})
