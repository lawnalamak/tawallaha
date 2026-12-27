/**
 * حزمة الويب التي يضمّنها تطبيق آيفون، في WebKit، مع bridge.js الحقيقي ونواة Swift الحقيقية
 * أمام خادم تولاها الحقيقي محليًا. المستبدل هنا وحده غلاف WKWebView.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { get } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const ios = root + 'src/portals/personal/ios/'
const ORIGIN = 'https://app.tawallaha.test'
const bridge = readFileSync(ios + 'Tawallaha/bridge.js', 'utf8')

let host: ChildProcess
let ask: (input: object) => Promise<any>

test.beforeAll(() => {
  host = spawn(process.env.TW_BRIDGE_HOST!, [], {
    env: { ...process.env, TW_WEB: ios + 'web' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const waiting = new Map<number, (value: any) => void>()
  let next = 0
  createInterface({ input: host.stdout! }).on('line', (line) => {
    const output = JSON.parse(line)
    waiting.get(output.id)!(output)
  })
  ask = (input) =>
    new Promise((resolve) => {
      waiting.set(++next, resolve)
      host.stdin!.write(JSON.stringify({ ...input, id: next }) + '\n')
    })
})
test.afterAll(() => host.kill())

const codeFor = (email: string) =>
  new Promise<string>((resolve, reject) => {
    get(process.env.TW_SERVER + '/__test/code?email=' + encodeURIComponent(email), (response) => {
      let body = ''
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => resolve(body))
    }).on('error', reject)
  })

/** ما يصل الصفحة من الجانب الأصلي، لفحص أن الكوكي لا يمر. */
const replies: any[] = []
const pageErrors: string[] = []

async function native(context: BrowserContext) {
  await context.exposeFunction('__native', async (message: unknown) => {
    const output = await ask({ op: 'fetch', message })
    replies.push(output)
    return output
  })
  await context.addInitScript(`
    Object.defineProperty(window, 'webkit', { configurable: true, value: { messageHandlers: {
      tawallahaApi: { postMessage: async (m) => {
        const r = await window.__native(m)
        if (r.error) throw new Error(r.error)
        return r.value
      } } } } })
  `)
  await context.addInitScript(bridge)
  await context.route(ORIGIN + '/**', async (route) => {
    const url = route.request().url().replace(ORIGIN, 'tawallaha://app')
    const { value } = await ask({ op: 'load', url, range: route.request().headers().range })
    await route.fulfill({
      status: value.status,
      headers: value.headers,
      body: Buffer.from(value.body, 'base64'),
    })
  })
  // لا يخرج من الاختبار طلب إلى أي مكان آخر.
  await context.route(/^https?:\/\/(?!app\.tawallaha\.test)/, (route) => route.abort())
}

test.describe.configure({ mode: 'serial' })
let context: BrowserContext
let page: Page
const email = 'simulator.iphone@example.com'

test.beforeAll(async ({ browser }, info) => {
  context = await browser.newContext({ ...info.project.use })
  await native(context)
  page = await context.newPage()
  page.on('pageerror', (error) => pageErrors.push(error.message))
})

test('الدخول بالبريد داخل التطبيق دون أن تصل الكوكي إلى الصفحة', async () => {
  await page.goto(ORIGIN + '/index.html')
  await page.getByRole('button', { name: 'الدخول بالبريد' }).click()
  await page.getByLabel('البريد الإلكتروني').fill(email)
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await expect(page.getByLabel('رمز الدخول')).toBeVisible()
  const code = await codeFor(email)
  expect(code).toMatch(/^\d{6}$/)
  await page.getByLabel('رمز الدخول').fill(code)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await expect(page.getByText('دخلت بالبريد')).toBeVisible()
  expect(await page.evaluate(() => document.cookie)).toBe('')
  expect(JSON.stringify(replies.map((r) => r.value?.headers ?? {}))).not.toMatch(/set-cookie|tw_s=/i)
})

test('رسالة مع صورة وملف تصل الخادم وتُعرض الصورة المحفوظة', async () => {
  await page.goto(ORIGIN + '/index.html#/chat')
  const png = readFileSync(root + 'src/portals/personal/public/icons/apple-touch.png')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles([
      { name: 'wall.png', mimeType: 'image/png', buffer: png },
      { name: 'note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') },
    ])
  await page.getByPlaceholder('اكتب طلبك هنا…').fill('أبي دهان لغرفة')
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(page.getByText('تمام، وصلتني.')).toBeVisible({ timeout: 20_000 })
  const image = page.locator('.attachment-image img').first()
  await expect.poll(() => image.getAttribute('src')).toContain('/api/personal/files/')
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(180)
  await expect(page.getByText('note.pdf')).toBeVisible()
})

test('تسجيل صوتي بصيغة آيفون يُرفع ويُعرض من الخادم', async () => {
  // محرك WebKit على لينكس بلا MediaRecorder ولا ميكروفون، فالمسجّل هنا مستبدل بملف M4A مولّد.
  // المختبر: مسار التطبيق من زر التسجيل إلى الرفع والعرض. التسجيل الفعلي يُفحص على محاكي أو جهاز.
  await page.evaluate(() => {
    const m4a = new Uint8Array(4096)
    m4a.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypM4A ')])
    class Recorder {
      state = 'inactive'
      mimeType = 'audio/mp4'
      ondataavailable?: (e: { data: Blob }) => void
      onstop?: () => void
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
        setTimeout(() => {
          this.ondataavailable?.({ data: new Blob([m4a], { type: 'audio/mp4' }) })
          this.onstop?.()
        })
      }
    }
    Object.assign(window, { MediaRecorder: Recorder })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    })
  })
  await page.getByRole('button', { name: 'تسجيل صوتي' }).click()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'إنهاء التسجيل' }).click()
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  const audio = page.locator('audio[src*="/api/personal/files/"]')
  await expect(audio).toHaveCount(1, { timeout: 20_000 })
  // ما يُنزَّل من الخادم هو ما سُجّل، بنوعه.
  const stored = await audio.evaluate(async (element) => {
    const response = await fetch(element.getAttribute('src')!)
    return {
      type: response.headers.get('content-type'),
      size: (await response.arrayBuffer()).byteLength,
    }
  })
  expect(stored).toEqual({ type: 'audio/mp4', size: 4096 })
})

test('الجلسة تبقى بعد إعادة فتح التطبيق', async () => {
  await page.reload()
  await page.goto(ORIGIN + '/index.html#/account')
  await expect(page.getByText('دخلت بالبريد')).toBeVisible()
})

test('داخل التطبيق لا دعوة تثبيت ولا حديث عن إذن المتصفح، وسياسة الخصوصية مضمّنة', async () => {
  await page.goto(ORIGIN + '/index.html#/account')
  await expect(page.getByRole('link', { name: 'الخصوصية والموافقات' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'ثبّت التطبيق' })).toHaveCount(0)
  await page.goto(ORIGIN + '/index.html#/account/alerts')
  await expect(page.getByRole('group').first()).toBeVisible()
  await expect(page.getByText('المتصفح')).toHaveCount(0)
  await page.goto(ORIGIN + '/index.html#/account/privacy')
  await expect(page.getByText('الميكروفون', { exact: true })).toBeVisible()
  await expect(page.locator('.rows').getByText('التنبيهات', { exact: true })).toHaveCount(0)
  const privacy = await context.newPage()
  await privacy.goto(ORIGIN + '/privacy.html')
  await expect(privacy.getByRole('heading', { name: 'سياسة خصوصية تطبيق تولاها' })).toBeVisible()
  await expect(privacy.getByText('آيفون').first()).toBeVisible()
  await privacy.close()
})

test('رفض الميكروفون أو الموقع يدل على إعدادات الجهاز لا المتصفح', async () => {
  await page.goto(ORIGIN + '/index.html#/chat')
  await page.evaluate(() => {
    const refuse = () => Promise.reject(new DOMException('no', 'NotAllowedError'))
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: refuse },
    })
  })
  await page.getByRole('button', { name: 'تسجيل صوتي' }).click()
  await expect(page.getByText('الميكروفون غير مسموح. فعّله من إعدادات الآيفون')).toBeVisible()
})

test('حذف الحساب من داخل التطبيق ثم دخول جديد فارغ', async () => {
  await page.goto(ORIGIN + '/index.html#/account')
  await page.getByRole('button', { name: 'احذف حسابي' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'احذف حسابي' }).click()
  await expect(page.getByRole('button', { name: 'ابدأ الآن' })).toBeVisible()
  expect(
    await page.evaluate(async () => {
      const headers = { 'x-tawallaha-client': 'personal' }
      return (await fetch('/api/personal/snapshot', { headers })).status
    }),
  ).toBe(401)
})

test('لا خطأ في الصفحة طوال الرحلة', () => {
  expect(pageErrors).toEqual([])
})
