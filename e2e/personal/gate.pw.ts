/**
 * فحص الجاهزية المعزول: التطبيق المبني مع الخادم الحقيقي محليًا (workerd + Durable Objects).
 * البريد والنموذج وواتساب بدائل محلية بقيم وهمية؛ لا يتصل بالإنتاج ولا بأي حساب.
 */
import { createHmac } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { defaults, ORIGIN, server, type Server } from './api.harness'

const built = fileURLToPath(new URL('../../dist/personal-e2e-server', import.meta.url))
const android = fileURLToPath(new URL('../../src/portals/personal/android/app/', import.meta.url))
/** قيم اختبار محلية لا علاقة لها بأي خدمة. */
const WA = { WA_LINK_SECRET: 'local-test-secret', WA_NUMBER: '966500000000' }
const PRINT = Array.from({ length: 32 }, () => 'AB').join(':')

let assets: string

test.beforeAll(() => {
  assets = mkdtempSync(join(tmpdir(), 'tw-gate-'))
  cpSync(built, join(assets, 'app'), { recursive: true })
})
test.afterAll(() => rmSync(assets, { recursive: true, force: true }))

test.use({ serviceWorkers: 'allow' })

async function local(bindings: Record<string, string>) {
  const srv = await server(bindings, { assets })
  return { srv, site: (await srv.mf.ready).origin }
}

const code = (srv: Server, email: string) =>
  /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]

async function askCode(page: Page, site: string, email: string) {
  await page.goto(site + '/app/#/signin')
  await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
}

async function enter(page: Page, srv: Server, email: string) {
  const box = page.getByRole('textbox', { name: 'رمز الدخول' })
  // يظهر المربع بعد أن يُرسل البريد؛ قراءة الرمز قبله تأخذ رمزًا قديمًا.
  await expect(box).toBeVisible()
  await box.fill(code(srv, email))
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await expect(page).toHaveURL(/#\/$/)
}

test('بريد متعطل ثم يعود، دخول، طلب، حذف لا يعود بعده شيء', async ({ page }) => {
  const { srv, site } = await local(defaults)
  try {
    const email = 'gate@example.com'
    srv.fake.mailDown = true
    await askCode(page, site, email)
    await expect(page.getByRole('alert')).toContainText('تعذر إرسال الرمز الآن')

    srv.fake.mailDown = false
    await page.getByRole('button', { name: 'أرسل الرمز' }).click()
    await enter(page, srv, email)

    srv.fake.model = () => ({ reply: 'أبشر، في أي حي؟' })
    await page.goto(site + '/app/#/chat')
    await page.getByRole('textbox', { name: 'اكتب طلبك هنا…' }).fill('أبي سباك اليوم')
    await page.getByRole('button', { name: 'أرسل', exact: true }).click()
    await expect(page.getByText('أبشر، في أي حي؟')).toBeVisible({ timeout: 10_000 })

    await page.goto(site + '/app/#/delete-account')
    await page.getByRole('button', { name: 'احذف حسابي' }).click()
    await page.getByRole('button', { name: 'احذف حسابي' }).last().click()
    await expect(page.getByText('تم الحذف.')).toBeVisible()

    // البريد نفسه من جديد: حساب فارغ.
    await askCode(page, site, email)
    await enter(page, srv, email)
    await page.goto(site + '/app/#/chat')
    await expect(page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })).toBeVisible()
    await expect(page.getByText('أبي سباك اليوم')).toHaveCount(0)
  } finally {
    await srv.stop()
  }
})

test('واتساب غير مفعّل يقال بوضوح، وبعد تفعيله يُربط الرقم برسالة موقّعة', async ({ page }) => {
  const off = await local(defaults)
  try {
    await page.goto(off.site + '/app/#/link')
    await page.getByRole('textbox', { name: 'رقم الجوال' }).fill('0500000001')
    await page.getByRole('button', { name: 'أعطني الرمز' }).click()
    await expect(page.getByRole('alert')).toContainText('ربط الجوال غير متاح حاليًا')
  } finally {
    await off.srv.stop()
  }

  const on = await local({ ...defaults, ...WA })
  try {
    await page.goto(on.site + '/app/#/link')
    await page.getByRole('textbox', { name: 'رقم الجوال' }).fill('0500000001')
    await page.getByRole('button', { name: 'أعطني الرمز' }).click()
    const shown = page.locator('.code')
    await expect(shown).toHaveText(/^TW-[A-Z2-9]{8}$/)
    const linkCode = (await shown.textContent())!
    // ما يمرره خادم واتساب: رسالة العميل ثم تأكيده، موقّعتين بالسر المشترك.
    for (const text of [linkCode, 'نعم ' + linkCode]) {
      const raw = JSON.stringify({ from: '966500000001', text, at: Date.now() })
      const signature = createHmac('sha256', WA.WA_LINK_SECRET).update(raw).digest('hex')
      const response = await on.srv.mf.dispatchFetch(ORIGIN + '/api/personal/internal/whatsapp/verify', {
        method: 'POST',
        body: raw,
        headers: { 'x-tawallaha-signature': 'sha256=' + signature },
      })
      expect(response.status).toBe(200)
    }
    await expect(page.getByRole('heading', { name: 'تم ربط رقمك' })).toBeVisible({
      timeout: 10_000,
    })
  } finally {
    await on.srv.stop()
  }
})

test('assetlinks يطابق حزمة أندرويد ورابط فتحها يخدمه الخادم', async () => {
  const packageName = /applicationId '([^']+)'/.exec(readFileSync(android + 'build.gradle', 'utf8'))![1]
  const manifest = readFileSync(android + 'src/main/AndroidManifest.xml', 'utf8')
  const start = new URL(/DEFAULT_URL"\s+android:value="([^"]+)"/.exec(manifest)![1])
  expect(start.origin).toBe(ORIGIN)
  const links = (srv: Server) => srv.mf.dispatchFetch(ORIGIN + '/.well-known/assetlinks.json')

  const before = await local(defaults)
  try {
    // دون بصمة التوقيع لا يُنشر ملف ناقص.
    expect((await links(before.srv)).status).toBe(404)
    const opened = await before.srv.mf.dispatchFetch(ORIGIN + start.pathname)
    expect(opened.status).toBe(200)
    expect(await opened.text()).toContain('<div id="root">')
  } finally {
    await before.srv.stop()
  }

  const after = await local({ ...defaults, PLAY_CERT_SHA256: PRINT })
  try {
    const response = await links(after.srv)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: [PRINT],
        },
      },
    ])
  } finally {
    await after.srv.stop()
  }
})

/** رابط حذف الحساب كما يُكتب في Play Console، مأخوذ من STORE.md نفسه. */
const deletionUrl = () =>
  new URL(
    /حذف الحساب\s*\|\s*`([^`]+)`/.exec(
      readFileSync(
        fileURLToPath(new URL('../../docs/portals/personal/STORE.md', import.meta.url)),
        'utf8',
      ),
    )![1],
  )
/** ما يفتحه التطبيق من أيقونته. */
const startUrl = () =>
  new URL(
    /DEFAULT_URL"\s+android:value="([^"]+)"/.exec(
      readFileSync(android + 'src/main/AndroidManifest.xml', 'utf8'),
    )![1],
  )
/** التطبيق محادثات فقط: لا رابط يفتح الاتصال الهاتفي. */
const noPhoneLinks = (page: Page) =>
  expect(page.locator('a[href^="tel:"], a[href^="sip:"], a[href^="callto:"]')).toHaveCount(0)

test('من أيقونة التطبيق ثم رابط الحذف المعلن: زائر غير داخل يدخل ويعود إلى الحذف', async ({ page }) => {
  const { srv, site } = await local(defaults)
  try {
    const email = 'play-delete@example.com'
    await page.goto(site + startUrl().pathname)
    await expect(page.getByRole('button', { name: 'ابدأ الآن' })).toBeVisible()
    await noPhoneLinks(page)

    const link = deletionUrl()
    await page.goto(site + link.pathname + link.hash)
    await noPhoneLinks(page)
    // زرّا الدخول (الشريط العلوي وزر الصفحة) كلاهما يحفظ العودة.
    const signIn = { name: 'الدخول بالبريد' }
    await page.locator('main .stack').getByRole('button', signIn).click()
    await expect(page).toHaveURL(/#\/signin$/)
    await page.goBack()
    await page.getByRole('alert').getByRole('button', signIn).click()
    await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
    await page.getByRole('button', { name: 'أرسل الرمز' }).click()
    const box = page.getByRole('textbox', { name: 'رمز الدخول' })
    await expect(box).toBeVisible()
    await box.fill(code(srv, email))
    await page.getByRole('button', { name: 'دخول', exact: true }).click()

    // يعود إلى صفحة الحذف من تلقائه، دون أن يبحث عنها.
    await expect(page.getByRole('button', { name: 'احذف حسابي' })).toBeVisible()

    srv.fake.model = () => ({ reply: 'أبشر، متى يناسبك؟' })
    await page.goto(site + '/app/#/chat')
    await page.getByRole('textbox', { name: 'اكتب طلبك هنا…' }).fill('أبي كهربائي بكرة')
    await page.getByRole('button', { name: 'أرسل', exact: true }).click()
    await expect(page.getByText('أبشر، متى يناسبك؟')).toBeVisible({ timeout: 10_000 })
    await noPhoneLinks(page)

    await page.goto(site + link.pathname + link.hash)
    await page.getByRole('button', { name: 'احذف حسابي' }).click()
    await page.getByRole('button', { name: 'احذف حسابي' }).last().click()
    await expect(page.getByText('تم الحذف.')).toBeVisible()
    await page.goto(site + '/app/#/chat')
    await expect(page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })).toBeVisible()
    await expect(page.getByText('أبي كهربائي بكرة')).toHaveCount(0)
  } finally {
    await srv.stop()
  }
})
