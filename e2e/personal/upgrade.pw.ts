/**
 * ترقية متصفح واحد من نسخة الويب المنشورة (0fabbcd) إلى هذه النسخة على العنوان نفسه، أمام الخادم
 * الحقيقي محليًا: حسابان وتبويبان وبيانات كتبتها النسخة القديمة. ما لا يُعرف صاحبه لا يظهر ولا يُرسل.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { box, built, deployed, send, signIn, site, srv, useRealServer } from './real.harness'

const RELEASE = '0fabbcd'
const root = fileURLToPath(new URL('../..', import.meta.url))
const source = join(root, 'dist', 'personal-release-' + process.pid)
const old = join(source, 'built')

useRealServer()
test.use({ serviceWorkers: 'allow' })

test.beforeAll(() => {
  test.setTimeout(120_000)
  mkdirSync(source, { recursive: true })
  const tar = execFileSync('git', ['archive', RELEASE, 'src/portals/personal', 'shared'], {
    cwd: root,
    maxBuffer: 50 * 1024 * 1024,
  })
  execFileSync('tar', ['-x', '-C', source], { input: tar })
  execFileSync(
    'npx',
    ['vite', 'build', '-c', join(source, 'src/portals/personal/vite.config.ts'), '--outDir', old],
    { cwd: root, env: { ...process.env, VITE_PERSONAL_API: '' } },
  )
})
test.afterAll(() => rmSync(source, { recursive: true, force: true }))
test.beforeEach(() => {
  srv.fake.model = () => ({ reply: 'أبشر' })
})

const LOGOUT = 'سجّل الخروج من هذا الجهاز'
const DELETE = 'احذف حسابي'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** كل ما في قاعدة التطبيق على الجهاز: مفتاح ← قيمة (المرفق: true). */
const disk = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const open = indexedDB.open('tawallaha-personal')
        open.onsuccess = () => {
          const store = open.result.transaction('kv').objectStore('kv')
          const keys = store.getAllKeys()
          const values = store.getAll()
          values.transaction!.oncomplete = () => {
            open.result.close()
            resolve(
              Object.fromEntries(
                keys.result.map((key, i) => [
                  String(key),
                  values.result[i] instanceof Blob ? true : values.result[i],
                ]),
              ),
            )
          }
        }
        open.onerror = () => reject(open.error)
      }),
  )
const onDisk = async (page: Page) => JSON.stringify(await disk(page))
const blobs = async (page: Page) =>
  Object.keys(await disk(page)).filter((key) => key.startsWith('blob:')).length

const attach = async (page: Page, name: string) => {
  const before = await page.locator('.draft-attachments > *').count()
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name, mimeType: 'image/png', buffer: PNG })
  await expect(page.locator('.draft-attachments > *')).toHaveCount(before + 1)
}
/** رسالة بمرفق دون انتظار رد: تبقى في صندوق الإرسال. */
async function queue(page: Page, text: string, file: string) {
  await box(page).fill(text)
  await attach(page, file)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(box(page)).toHaveValue('')
}
async function draft(page: Page, text: string, file: string) {
  await box(page).fill(text)
  await attach(page, file)
  await expect.poll(() => onDisk(page)).toContain(file)
}
/** انقطاع ثم انتهاء الجلسة: يعود الاتصال فيرد الخادم 401. */
async function expire(context: BrowserContext, page: Page) {
  const cookies = await context.cookies()
  await context.clearCookies()
  await context.setOffline(false)
  await expect(page.getByText('سجّل الدخول لنستلم طلبك')).toBeVisible()
  return cookies
}
/** ينشر هذه النسخة على العنوان نفسه ويفتحها في تبويب ثانٍ، حتى يتولى عاملها الجديد. */
async function upgrade(context: BrowserContext) {
  deployed.app = built
  const second = await context.newPage()
  await second.goto(site + '/app/')
  await expect
    .poll(() =>
      second.evaluate(async () => {
        const fresh = await (await fetch('./precache.js', { cache: 'no-store' })).text()
        const build = /__BUILD__="(\w+)"/.exec(fresh)![1]
        return (await caches.keys()).join() === 'tw-personal-' + build
      }),
    )
    .toBe(true)
  return second
}
/** يعود المستخدم إلى تبويب كان مفتوحًا قبل الترقية. */
async function comeBack(page: Page) {
  await page.bringToFront()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(1500)
}
/** رسائل صاحب جلسة المتصفح الآن وأسماء مرفقاتها، كما يجيب الخادم. */
const received = (page: Page) =>
  page.evaluate(async () => {
    const data = await (await fetch('/api/personal/snapshot')).json()
    return (data.messages as { from: string; text: string; attachments: { name: string }[] }[])
      .filter((m) => m.from === 'me')
      .map((m) => [m.text, ...m.attachments.map((a) => a.name)].join(' + '))
  })

/** لا يظهر للتبويب أثر لما كتبه غيره: لا نص ولا مرفق ولا عرض بالإرسال. */
async function nothingOfOthers(page: Page) {
  await page.goto(site + '/app/#/chat')
  await expect(box(page)).toBeVisible()
  await page.waitForTimeout(700)
  await expect(box(page)).toHaveValue('')
  await expect(page.locator('.draft-attachments')).toHaveCount(0)
  await expect(page.locator('.unclaimed')).toHaveCount(0)
  await expect(page.getByText(/ألف|مجهول/)).toHaveCount(0)
}

/** النسخة القديمة: الأول يرسل، ثم ينقطع، ثم تنتهي جلسته، ثم يُكتب على الجهاز دون جلسة. */
async function oldLeftovers(context: BrowserContext, page: Page, tag: string) {
  deployed.app = old
  await signIn(page, `aa-${tag}@example.com`)
  await send(page, 'طلب ألف')
  await context.setOffline(true)
  await queue(page, 'ألف المنتظرة', 'ألف-رسالة.png')
  const cookies = await expire(context, page)
  await context.setOffline(true)
  await queue(page, 'مجهولة الصاحب', 'مجهول-رسالة.png')
  await draft(page, 'مسودة مجهولة', 'مجهول-مسودة.png')
  await context.setOffline(false)
  return cookies
}

test('ما كتبته النسخة القديمة دون جلسة لا يظهر للتالي ولا يُرسل له، ولا من تبويب بقي مفتوحًا', async ({
  page,
  context,
}) => {
  const first = await oldLeftovers(context, page, 'up')
  const second = await upgrade(context)

  // يدخل الثاني ويعود إلى التبويب القديم فورًا، قبل أن يُعاد تحميله.
  await signIn(second, 'bb-up@example.com')
  await comeBack(page)
  // التبويب الذي بقي على الشيفرة القديمة يُعاد تحميله مع مساره، فلا يكتب بعدها مجهولًا.
  await expect(page).toHaveURL(/\/app\/\?v=\w+#\//)
  await nothingOfOthers(page)
  await nothingOfOthers(second)
  await send(second, 'طلب باء')
  expect(await received(second)).toEqual(['طلب باء'])

  // خروج الثاني لا يمس ما للأول ولا ما لا يُعرف صاحبه.
  await draft(second, 'مسودة باء', 'باء-مسودة.png')
  const before = await blobs(second)
  await second.goto(site + '/app/#/account')
  await second.getByRole('button', { name: LOGOUT }).click()
  await second.getByRole('dialog').getByRole('button', { name: LOGOUT }).click()
  await expect(second).toHaveURL(/#\/welcome/)
  expect(await blobs(second)).toBe(before - 1)
  const kept = await onDisk(second)
  expect(kept).not.toContain('باء')
  // ما لا يُعرف صاحبه معزول كما هو على الجهاز.
  expect(Object.keys(await disk(second)).filter((key) => key.startsWith('unknown:'))).toHaveLength(2)
  for (const left of ['ألف المنتظرة', 'مجهولة الصاحب', 'مسودة مجهولة']) expect(kept).toContain(left)

  // يعود الأول: رسالته تُرسل بمرفقها، وما لا يُعرف صاحبه لا يُعرض عليه أيضًا.
  await context.addCookies(first)
  await second.goto(site + '/app/#/chat')
  await second.reload()
  await expect.poll(() => received(second)).toEqual(['طلب ألف', 'ألف المنتظرة + ألف-رسالة.png'])
  await expect(second.locator('.unclaimed')).toHaveCount(0)
  await expect(box(second)).toHaveValue('')

  // حذف حسابه يمسح ما له وحده.
  await draft(second, 'مسودة ألف', 'ألف-مسودة.png')
  const held = await blobs(second)
  await second.goto(site + '/app/#/account')
  await second.getByRole('button', { name: DELETE }).click()
  await second.getByRole('dialog').getByRole('button', { name: DELETE }).click()
  await expect(second).toHaveURL(/#\/welcome/)
  expect(await blobs(second)).toBe(held - 1)
  expect(await onDisk(second)).not.toContain('ألف')
  expect(await onDisk(second)).toContain('مسودة مجهولة')
})

test('جهاز لم يدخله حساب قط: ما كتبه الضيف في القديمة يبقى له ويُعرض على من يدخل', async ({
  page,
  context,
}) => {
  deployed.app = old
  await page.goto(site + '/app/#/chat')
  await queue(page, 'رسالة ضيف', 'ضيف-رسالة.png')
  await draft(page, 'مسودة ضيف', 'ضيف-مسودة.png')
  const second = await upgrade(context)

  await signIn(second, 'aa-fresh@example.com')
  await second.goto(site + '/app/#/chat')
  await expect(second.locator('.unclaimed')).toContainText('رسالة ضيف')
  await expect(box(second)).toHaveValue('مسودة ضيف')
  await expect(second.locator('.draft-attachments > *')).toHaveCount(1)
})

test('مسودة كتبها صاحب الجهاز دون اتصال قبل أي تأكيد لا تذهب لغيره، وتعود له', async ({
  page,
  context,
}) => {
  await signIn(page, 'aa-cold@example.com')
  const first = await context.cookies()
  await page.goto(site + '/app/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  await page.goto(site + '/app/#/chat')
  await page.reload()
  await draft(page, 'مسودة ألف', 'ألف-مسودة.png')
  await page.close()

  // تنتهي جلسته ويدخل غيره.
  await context.clearCookies()
  await context.setOffline(false)
  const second = await context.newPage()
  await signIn(second, 'bb-cold@example.com')
  await nothingOfOthers(second)
  await second.goto(site + '/app/#/account')
  await second.getByRole('button', { name: LOGOUT }).click()
  await second.getByRole('dialog').getByRole('button', { name: LOGOUT }).click()
  await expect(second).toHaveURL(/#\/welcome/)
  await nothingOfOthers(second)

  await context.addCookies(first)
  await second.reload()
  await expect(box(second)).toHaveValue('مسودة ألف')
  await expect(second.locator('.draft-attachments > *')).toHaveCount(1)
})

test('تبويب ضيف فُتح قبل دخول الأول: ما يُكتب فيه بعد انتهاء جلسته لا يذهب لغيره', async ({
  page,
  context,
}) => {
  await page.goto(site + '/app/#/chat')
  await expect(box(page)).toBeVisible()
  const other = await context.newPage()
  await signIn(other, 'aa-idle@example.com')
  await context.clearCookies()
  await other.reload()
  await expect.poll(async () => (await disk(other)).ended).toBeTruthy()
  await draft(page, 'مسودة ألف', 'ألف-مسودة.png')

  await signIn(page, 'bb-idle@example.com')
  await nothingOfOthers(page)
})

test('تسجيل صوتي بدأه الأول لا يصير في مسودة من دخل أثناءه', async ({ page, context }) => {
  await context.grantPermissions(['microphone'])
  await signIn(page, 'aa-rec@example.com')
  const first = await context.cookies()
  await page.goto(site + '/app/#/chat')
  await page.getByRole('button', { name: 'تسجيل صوتي' }).first().click()
  await expect(page.getByRole('button', { name: 'إنهاء التسجيل' })).toBeVisible()

  await context.clearCookies()
  const second = await context.newPage()
  await signIn(second, 'bb-rec@example.com')
  await comeBack(page)
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'إنهاء التسجيل' }).click()
  await page.waitForTimeout(800)
  await expect(page.locator('.draft-attachments')).toHaveCount(0)
  await nothingOfOthers(second)

  await context.addCookies(first)
  await second.reload()
  await expect(second.locator('.draft-attachments > *')).toHaveCount(1)
})

test('رابط كتبه الأول ولم يضفه لا يبقى أمام من دخل من تبويب آخر', async ({ page, context }) => {
  await signIn(page, 'aa-link@example.com')
  await page.goto(site + '/app/#/chat')
  await page.getByRole('button', { name: 'رابط', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('https://example.com/alf')

  await context.clearCookies()
  const second = await context.newPage()
  await signIn(second, 'bb-link@example.com')
  await comeBack(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
