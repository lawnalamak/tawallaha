/**
 * تبويبان في متصفح واحد (كوكي جلسة واحدة) وحسابان وهميان، أمام الخادم الحقيقي:
 * لا يُحذف ولا يُخرَج إلا الحساب المعروض، ولا يمس ذلك جلسة الآخر ولا بياناته.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { box, held, holds, send, signIn, site, srv, useRealServer } from './real.harness'

useRealServer()

const LOGOUT = 'سجّل الخروج من هذا الجهاز'
const DELETE = 'احذف حسابي'
const CHANGED = 'تبدل الحساب من تبويب آخر'

test.beforeEach(() => {
  srv.fake.model = () => ({ reply: 'أبشر' })
})

/** صاحب جلسة المتصفح الآن ورسائله، كما يجيب الخادم. */
const owner = (page: Page) =>
  page.evaluate(async () => {
    const response = await fetch('/api/personal/snapshot')
    if (!response.ok) return { status: response.status, email: '', texts: [] as string[] }
    const data = await response.json()
    return {
      status: response.status,
      email: data.account.emailMasked as string,
      texts: (data.messages as { from: string; text: string }[])
        .filter((m) => m.from === 'me')
        .map((m) => m.text),
    }
  })

/** جلسة الحساب الأول تبقى على الخادم بعد دخول غيره؛ نسألها بكوكيها المحفوظة. */
async function session(context: BrowserContext) {
  const cookie = (await context.cookies()).find((c) => c.name === 'tw_s')!.value
  return async () => {
    const client = srv.client()
    client.jar.set('tw_s', cookie)
    const reply = await client.get('/snapshot')
    return {
      status: reply.status,
      texts: (reply.json?.messages ?? [])
        .filter((m: { from: string }) => m.from === 'me')
        .map((m: { text: string }) => m.text),
    }
  }
}

/** الأول في تبويب، ثم يدخل الثاني من تبويب آخر. */
async function twoAccounts(context: BrowserContext, first: Page, tag: string) {
  await signIn(first, `aa-${tag}@example.com`)
  await send(first, 'طلب ألف')
  const a = await session(context)
  return {
    a,
    async switchToSecond() {
      // المتصفح يفقد كوكي الأول (وجلسته على الخادم باقية) ثم يدخل الثاني من تبويب آخر.
      await context.clearCookies()
      const second = await context.newPage()
      await signIn(second, `bb-${tag}@example.com`)
      await send(second, 'طلب باء')
      return second
    },
  }
}

const intact = async (second: Page, a: Awaited<ReturnType<typeof session>>) => {
  expect(await owner(second)).toEqual({ status: 200, email: 'bb•••@example.com', texts: ['طلب باء'] })
  expect(await a()).toEqual({ status: 200, texts: ['طلب ألف'] })
}

const press = async (page: Page, name: string) => {
  await page.getByRole('button', { name }).click()
  await page.getByRole('dialog').getByRole('button', { name }).click()
}

test('تبويب متأخر يعرض الأول: الخروج والحذف يرفضهما الخادم ولا يمسان الثاني', async ({
  page,
  context,
}) => {
  const { a, switchToSecond } = await twoAccounts(context, page, 'stale')
  await page.goto(site + '/app/#/account')
  await expect(page.getByText('aa•••@example.com')).toBeVisible()
  // لم يبلغ هذا التبويب خبر التبديل بعد.
  await page.route('**/api/personal/snapshot', (route) => route.abort())
  const second = await switchToSecond()

  for (const name of [LOGOUT, DELETE]) {
    await press(page, name)
    await expect(page.getByText(CHANGED)).toBeVisible()
    await expect(page).toHaveURL(/#\/account$/)
    await intact(second, a)
    await expect(page.getByText(CHANGED)).toBeHidden({ timeout: 10_000 })
  }
})

for (const screen of ['account', 'delete-account'])
  test(`نافذة تأكيد الحذف التي فُتحت على الأول لا تحذف الثاني (${screen})`, async ({ page, context }) => {
    const { a, switchToSecond } = await twoAccounts(context, page, screen)
    await page.goto(site + '/app/#/' + screen)
    await page.getByRole('button', { name: DELETE }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    const second = await switchToSecond()

    // العودة إلى التبويب الأول: يحدّث نفسه فيعرض الثاني، والنافذة ما زالت من قبل.
    await page.bringToFront()
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByText('bb•••@example.com')).toBeVisible()
    const yes = page.getByRole('dialog').getByRole('button', { name: DELETE })
    // إن بقيت النافذة ضغطنا «نعم» وانتظرنا جواب الخادم، حتى لا يسبق الفحصُ الضررَ.
    if (await yes.isVisible()) {
      const answered = page.waitForResponse((r) => r.request().method() === 'DELETE')
      await yes.click()
      await answered
    }

    await intact(second, a)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

const remember = async (page: Page, value: string) => {
  await page.goto(site + '/app/#/account/memory')
  await page.getByRole('switch', { name: 'اسمح لتولاها يتذكر' }).click()
  await page.getByRole('button', { name: 'أضف معلومة' }).click()
  await page.getByRole('textbox', { name: 'المعلومة' }).fill(value)
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await expect(page.getByText(value)).toBeVisible()
}

test('نافذة «امسح كل الذاكرة» التي فُتحت على الأول لا تمسح ذاكرة الثاني', async ({ page, context }) => {
  const { switchToSecond } = await twoAccounts(context, page, 'memory')
  await remember(page, 'يحب القهوة')
  await page.getByRole('button', { name: 'امسح كل الذاكرة' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  const second = await switchToSecond()
  await remember(second, 'يحب الشاي')

  await page.bringToFront()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByText('يحب الشاي')).toBeVisible()
  const yes = page.getByRole('dialog').getByRole('button', { name: 'امسح كل الذاكرة' })
  if (await yes.isVisible()) {
    const answered = page.waitForResponse((r) => r.request().method() === 'POST')
    await yes.click()
    await answered
  }
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await second.reload()
  await expect(second.getByText('يحب الشاي')).toBeVisible()
})

test('رد حذف الأول إذا تأخر لا يمسح جلسة الثاني التي فُتحت أثناءه', async ({ page, context }) => {
  await signIn(page, 'aa-late@example.com')
  await page.goto(site + '/app/#/account')
  await expect(page.getByText('aa•••@example.com')).toBeVisible()
  let release = () => {}
  holds.set('DELETE /api/personal/account', new Promise<void>((done) => (release = done)))
  await press(page, DELETE)
  await expect.poll(() => held).toContain('DELETE /api/personal/account')

  const second = await context.newPage()
  await signIn(second, 'bb-late@example.com', () => setTimeout(release, 1500))

  await expect(page).toHaveURL(/#\/welcome/)
  expect(await owner(second)).toMatchObject({ status: 200, email: 'bb•••@example.com' })
})

test('خروج الأول لا يمسح رسالة الثاني التي تنتظر على الجهاز', async ({ page, context }) => {
  // هذا التبويب فتح قبل أن يكتب الثاني رسالته، فلا يعرفها من ذاكرته.
  await page.goto(site + '/app/')
  await expect(page.getByRole('button', { name: 'الدخول بالبريد' })).toBeVisible()
  const second = await context.newPage()
  await signIn(second, 'bb-queue@example.com')
  await second.route('**/api/personal/commands', (route) => route.abort())
  await second.goto(site + '/app/#/chat')
  await box(second).fill('رسالة باء المنتظرة')
  await second.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(second.getByText('محفوظة، تنتظر الاتصال')).toBeVisible()
  await second.close()
  await context.clearCookies()

  await signIn(page, 'aa-queue@example.com')
  await page.goto(site + '/app/#/account')
  await press(page, LOGOUT)
  await expect(page).toHaveURL(/#\/welcome/)

  const waiting = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('tawallaha-personal')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const read = open.result.transaction('kv').objectStore('kv').get('outbox')
          read.onsuccess = () => resolve((read.result ?? []).map((q: { text: string }) => q.text))
        }
      }),
  )
  expect(waiting).toEqual(['رسالة باء المنتظرة'])
})

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

test.describe('المرفقات الخاصة', () => {
  test.use({ serviceWorkers: 'allow' })

  test('بعد وصول الرسالة لا تبقى نسخة من مرفقها على الجهاز', async ({ page }) => {
    await signIn(page, 'aa-sent@example.com')
    await page.goto(site + '/app/#/chat')
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({ name: 'خاصة.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') })
    await box(page).fill('مع صورة')
    await page.getByRole('button', { name: 'أرسل', exact: true }).click()
    await expect(page.locator('.message.theirs').getByText('أبشر')).toBeVisible()

    const files = () =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve, reject) => {
            const open = indexedDB.open('tawallaha-personal')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const read = open.result.transaction('kv').objectStore('kv').getAllKeys()
              read.onsuccess = () =>
                resolve(read.result.map(String).filter((key) => key.startsWith('blob:')))
            }
          }),
      )
    await expect.poll(files).toEqual([])
    await expect(page.locator('.message.mine img')).toHaveAttribute('src', /\/api\/personal\//)
    const shown = page.locator('.message.mine img')
    await expect.poll(() => shown.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  })

  test('لا تبقى في أي مخبأ: لا يقرؤها حساب آخر ولا تُفتح دون اتصال', async ({ page, context }) => {
    await signIn(page, 'aa-file@example.com')
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    const file = await page.evaluate(async (data) => {
      const png = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      const { account } = await (await fetch('/api/personal/snapshot')).json()
      const form = new FormData()
      form.set('id', crypto.randomUUID())
      form.set('file', new File([png], 'خاصة.png', { type: 'image/png' }))
      const stored = await fetch('/api/personal/attachments', {
        method: 'POST',
        headers: { 'x-tawallaha-client': 'personal', 'x-tawallaha-account': account.id },
        body: form,
      })
      return (await stored.json()).url as string
    }, PNG)
    const get = () =>
      page.evaluate(async (url) => {
        try {
          const response = await fetch(url)
          return { status: response.status, cache: response.headers.get('cache-control') }
        } catch {
          return { status: 0, cache: null }
        }
      }, file)
    expect(await get()).toEqual({ status: 200, cache: 'no-store' })

    await context.setOffline(true)
    expect((await get()).status).toBe(0)
    await context.setOffline(false)

    await context.clearCookies()
    await signIn(page, 'bb-file@example.com')
    expect((await get()).status).toBe(404)
  })
})
