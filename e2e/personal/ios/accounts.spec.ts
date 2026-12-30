/**
 * عزل حسابين مربوطين بواتساب داخل غلاف آيفون (محاكاة): خروج، تبديل، رد متأخر، مرفقات.
 * الأرقام وهمية، وتأكيد واتساب يحاكيه الحارنس ولا يُرسل شيء.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { harness, ORIGIN, root, startHost } from './bridge'

const A = '+966501111111'
const B = '+966502222222'
const C = '+966503333333'
const SIGN_OUT = 'سجّل الخروج من هذا الجهاز'

let host: ReturnType<typeof startHost>
let context: BrowserContext
let page: Page
const pageErrors: string[] = []

// دون serial: كل حالة تُظهر نتيجتها ولو فشلت سابقتها.
test.beforeAll(async ({ browser }, info) => {
  host = startHost()
  context = await browser.newContext({ ...info.project.use })
  await host.native(context)
  page = await context.newPage()
  page.on('pageerror', (error) => pageErrors.push(error.message))
})
test.afterAll(async () => {
  await harness('/__test/release')
  await context.close()
  host.stop()
})

const confirm = (phone: string, code: string) =>
  harness(`/__test/whatsapp?phone=${encodeURIComponent(phone)}&code=${code}`)

async function linkPhone(phone: string) {
  await page.goto(ORIGIN + '/index.html#/link')
  await page.getByLabel('رقم الجوال').fill(phone)
  await page.getByRole('button', { name: 'أعطني الرمز' }).click()
  const code = page.locator('.code')
  await expect(code).toHaveText(/^TW-/)
  await confirm(phone, (await code.textContent())!)
  await expect(page.getByRole('heading', { name: 'تم ربط رقمك' })).toBeVisible({ timeout: 15_000 })
}

/** `offline`: ينقطع الاتصال بعد ظهور الشاشة وقبل الضغط. */
async function signOut(offline = false) {
  await page.goto(ORIGIN + '/index.html#/account')
  await page.getByRole('button', { name: SIGN_OUT }).waitFor()
  host.network.up = !offline
  await page.getByRole('button', { name: SIGN_OUT }).click()
  await page.getByRole('dialog').getByRole('button', { name: SIGN_OUT }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // آخر خطوة في الخروج؛ دونها يسبقها انتقال الاختبار التالي.
  await expect(page).toHaveURL(/#\/welcome/)
}

async function send(text: string, files: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  await page.goto(ORIGIN + '/index.html#/chat')
  if (files.length) await page.locator('input[type=file]').first().setInputFiles(files)
  await page.getByPlaceholder('اكتب طلبك هنا…').fill(text)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
}

/** ما تعطيه الجلسة المحفوظة في الجانب الأصلي الآن. */
const session = () =>
  page.evaluate(async () => {
    const response = await fetch('/api/personal/snapshot', {
      headers: { 'x-tawallaha-client': 'personal' },
    })
    const body = response.ok ? await response.json() : null
    return {
      status: response.status,
      phone: (body?.account?.phoneMasked ?? '') as string,
      texts: ((body?.messages ?? []) as { from: string; text: string }[])
        .filter((m) => m.from === 'me')
        .map((m) => m.text),
      files: ((body?.messages ?? []) as { attachments: { url: string }[] }[]).flatMap((m) =>
        m.attachments.map((a) => a.url),
      ),
    }
  })

const png = () => readFileSync(root + 'src/portals/personal/public/icons/apple-touch.png')
let filesOfA: string[] = []

test('التبديل بين حسابين: لا رسالة ولا مرفق من الأول عند الثاني، ويعود كلٌ لحسابه', async () => {
  await linkPhone(A)
  await send('سر الحساب الأول', [
    { name: 'wall-a.png', mimeType: 'image/png', buffer: png() },
    { name: 'secret-a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') },
  ])
  await expect(page.getByText('تمام، وصلتني.')).toBeVisible({ timeout: 20_000 })
  filesOfA = (await session()).files
  expect(filesOfA).toHaveLength(2)

  await signOut()
  expect((await session()).status).toBe(401)
  await linkPhone(B)
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect(page.getByPlaceholder('اكتب طلبك هنا…')).toBeVisible()
  await expect(page.getByText('سر الحساب الأول')).toHaveCount(0)
  await expect(page.getByText('secret-a.pdf')).toHaveCount(0)
  expect(await session()).toMatchObject({ phone: '•••• 2222', texts: [], files: [] })
  // رابط مرفق الأول لا يفتح بجلسة الثاني.
  for (const file of filesOfA)
    expect(await page.evaluate(async (path) => (await fetch(path)).status, file)).toBe(404)

  await send('طلب الحساب الثاني')
  await expect(page.getByText('تمام، وصلتني.')).toBeVisible({ timeout: 20_000 })
  await signOut()
  await linkPhone(A)
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect(page.getByText('سر الحساب الأول').first()).toBeVisible()
  await expect(page.getByText('secret-a.pdf')).toBeVisible()
  await expect(page.getByText('طلب الحساب الثاني')).toHaveCount(0)
})

test('رد رسالة الأول إن تأخر حتى دخل الثاني لا يظهر عنده', async () => {
  await harness('/__test/hold?path=/api/personal/commands')
  await send('رسالة متأخرة للأول')
  await expect.poll(() => harness('/__test/held')).toBe('1')
  await signOut()
  await linkPhone(B)
  await harness('/__test/release')
  await page.waitForTimeout(1000)
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect(page.getByText('طلب الحساب الثاني').first()).toBeVisible()
  await expect(page.getByText('رسالة متأخرة للأول')).toHaveCount(0)
  expect((await session()).phone).toBe('•••• 2222')
})

test('خروج دون اتصال ثم دخول رقم آخر لا يبقي جلسة الأول', async () => {
  await signOut(true)
  host.network.up = true
  await linkPhone(A)
  expect(await session()).toMatchObject({ phone: '•••• 1111' })
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect(page.getByText('طلب الحساب الثاني')).toHaveCount(0)
})

/** جهاز ثانٍ لصاحب الرقم ينهي جلسة التطبيق من «أجهزتي». */
async function revokeFromAnotherDevice(phone: string) {
  const jar = new Map<string, string>()
  async function call(method: string, path: string, body?: object, account?: string) {
    const response = await fetch(process.env.TW_SERVER + '/api/personal' + path, {
      method,
      headers: {
        'x-tawallaha-client': 'personal',
        cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
        ...(account ? { 'x-tawallaha-account': account } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1))
    }
    return response.json() as Promise<any>
  }
  const link = await call('POST', '/link', { phone })
  await confirm(phone, link.code)
  const { account } = await call('GET', '/link/' + link.linkId)
  const { sessions } = await call('GET', '/snapshot')
  const others = sessions.filter((s: { current: boolean }) => !s.current)
  for (const other of others)
    await call(
      'POST',
      '/commands',
      { id: crypto.randomUUID(), type: 'session.revoke', sessionId: other.id },
      account.id,
    )
}

test('جلسة أُنهيت من جهاز آخر لا تمنع ربط رقم آخر على هذا الجهاز', async () => {
  await revokeFromAnotherDevice(A)
  await page.goto(ORIGIN + '/index.html#/chat')
  await page.reload()
  await expect(page.getByText('سجّل الدخول لنستلم طلبك.')).toBeVisible()
  await linkPhone(B)
  expect((await session()).phone).toBe('•••• 2222')
})

test('طلب ألغته الصفحة (مهلة) لا يبدّل الجلسة إن وصل رده متأخرًا', async () => {
  await signOut()
  await page.goto(ORIGIN + '/index.html')
  const linkId = await page.evaluate(async (phone) => {
    const response = await fetch('/api/personal/link', {
      method: 'POST',
      headers: { 'x-tawallaha-client': 'personal', 'content-type': 'application/json' },
      body: JSON.stringify({ phone }),
    })
    const link = await response.json()
    ;(window as any).__code = link.code
    return link.linkId as string
  }, C)
  await confirm(C, await page.evaluate(() => (window as any).__code))
  await harness('/__test/hold?path=/api/personal/link/')
  await page.evaluate((id) => {
    const abort = new AbortController()
    ;(window as any).__abort = () => abort.abort()
    ;(window as any).__late = fetch('/api/personal/link/' + id, {
      headers: { 'x-tawallaha-client': 'personal' },
      signal: abort.signal,
    }).then(
      () => 'answered',
      (error) => error.name,
    )
  }, linkId)
  await expect.poll(() => harness('/__test/held')).toBe('1')
  expect(
    await page.evaluate(async () => {
      ;(window as any).__abort()
      return (window as any).__late
    }),
  ).toBe('AbortError')
  await linkPhone(B)
  await harness('/__test/release')
  await page.waitForTimeout(1500)
  expect(await session()).toMatchObject({ status: 200, phone: '•••• 2222' })
})

test('صورة تأخرت في العرض لا تصل بعد الخروج ودخول حساب آخر', async () => {
  await signOut()
  await linkPhone(A)
  await page.reload()
  await harness('/__test/hold?path=/api/personal/files/')
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect.poll(() => harness('/__test/held')).toBe('1')
  await signOut()
  await linkPhone(B)
  const seen = host.loads.length
  await harness('/__test/release')
  await expect.poll(() => host.loads.length).toBeGreaterThan(seen)
  expect(host.loads.at(-1)).toEqual({ path: filesOfA[0], status: 404 })
  await page.goto(ORIGIN + '/index.html#/chat')
  await expect(page.locator(`img[src="${filesOfA[0]}"]`)).toHaveCount(0)
})

test('حذف ينتظر رد الخادم لا يبدأ جلب صورة، ورفضه يعيدها', async () => {
  await page.goto(ORIGIN + '/index.html#/chat')
  await page.reload()
  await expect(page.getByText('طلب الحساب الثاني').first()).toBeVisible()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'wall-b.png', mimeType: 'image/png', buffer: png() })
  // المرفق جاهز في المسودة قبل الإرسال.
  await expect(page.getByRole('button', { name: /wall-b\.png/ }).first()).toBeVisible()
  await page.getByPlaceholder('اكتب طلبك هنا…').fill('صورة للثاني')
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  const image = page.locator('img[src^="/api/personal/files/"]').first()
  const shows = () =>
    expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await shows()
  const file = (await image.getAttribute('src'))!
  await page.goto(ORIGIN + '/index.html#/account')
  await harness('/__test/fail?path=/api/personal/account&status=409')
  await harness('/__test/hold?path=/api/personal/account')
  await page.getByRole('button', { name: 'احذف حسابي' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'احذف حسابي' }).click()
  await expect.poll(() => harness('/__test/held')).toBe('1')

  const before = await harness('/__test/fetched')
  const seen = host.loads.length
  await page.evaluate((src) => void (new Image().src = src + '?again'), file)
  await expect.poll(() => host.loads.length).toBeGreaterThan(seen)
  expect(host.loads.at(-1)).toEqual({ path: file, status: 404 })
  expect(await harness('/__test/fetched')).toBe(before)

  await harness('/__test/release')
  await expect(page.getByText('تبدل الحساب من تبويب آخر')).toBeVisible()
  await page.goto(ORIGIN + '/index.html#/chat')
  await shows()
  expect((await session()).phone).toBe('•••• 2222')
})

test('حذف لم يتأكد ثم إعادة فتح التطبيق: لا صورة حتى يؤكد الخادم الجلسة', async () => {
  const image = page.locator('img[src^="/api/personal/files/"]').first()
  const shows = () =>
    expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await page.goto(ORIGIN + '/index.html#/chat')
  await shows()
  const file = (await image.getAttribute('src'))!
  await page.goto(ORIGIN + '/index.html#/account')
  await harness('/__test/fail?path=/api/personal/account&status=503')
  await page.getByRole('button', { name: 'احذف حسابي' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'احذف حسابي' }).click()
  await expect(page.getByText('لا يوجد اتصال. تأكد من الشبكة')).toBeVisible()

  // صفحة ثابتة من الحزمة: لا تطبيق يعمل فيها فيطلب لقطة قبل الفحص.
  await page.goto(ORIGIN + '/privacy.html')
  await host.reopen()
  const before = await harness('/__test/fetched')
  const seen = host.loads.length
  await page.evaluate((src) => void (new Image().src = src + '?reopened'), file)
  await expect.poll(() => host.loads.length).toBeGreaterThan(seen)
  expect(host.loads.at(-1)).toEqual({ path: file, status: 404 })
  expect(await harness('/__test/fetched')).toBe(before)

  // يفتح التطبيق فيطلب لقطة، وبعدها تظهر الصورة.
  await page.goto(ORIGIN + '/index.html#/chat')
  await shows()
  expect((await session()).phone).toBe('•••• 2222')
})

test('لا خطأ في الصفحة خلال التبديل', () => {
  expect(pageErrors).toEqual([])
})
