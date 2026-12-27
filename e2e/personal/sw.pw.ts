/**
 * عامل الخدمة مفعّل، أمام الخادم الحقيقي (workerd) على نطاق واحد معه خدمة شركاء.
 * الوسيط المحلي يضيف /partner/v1 ويفرض no-store على ملفات يختارها الاختبار.
 */
import { cpSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { defaults, server, type Server } from './api.harness'

const built = fileURLToPath(new URL('../../dist/personal-e2e-server', import.meta.url))
const noStore = new Set<string>()
let srv: Server
let site: string
let assets: string
let proxy: ReturnType<typeof createServer>

test.beforeAll(async () => {
  assets = mkdtempSync(join(tmpdir(), 'tw-sw-'))
  cpSync(built, join(assets, 'app'), { recursive: true })

  srv = await server(defaults, { assets })
  const upstream = (await srv.mf.ready).origin
  proxy = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://x').pathname
    // خدمة أخرى على النطاق نفسه، ورد ملف داخل /app/ ليس من ملفات البناء. كلاهما قابل للتخزين.
    if (path.startsWith('/partner/v1/') || path === '/app/export.json') {
      const html = path.endsWith('/blank')
      res.writeHead(200, {
        'content-type': html ? 'text/html' : 'application/json',
        'cache-control': 'public, max-age=3600',
      })
      return res.end(html ? '<!doctype html><title>blank</title>' : '{"secret":"PARTNER-SECRET"}')
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers))
      if (!['host', 'connection', 'content-length', 'accept-encoding'].includes(name))
        headers.set(name, String(value))
    if (req.headers.origin) headers.set('origin', upstream)
    const found = await fetch(upstream + req.url, {
      method: req.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: 'manual',
    })
    const out: Record<string, string | string[]> = {}
    found.headers.forEach((value, name) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie'].includes(name))
        out[name] = value
    })
    if (found.headers.getSetCookie().length) out['set-cookie'] = found.headers.getSetCookie()
    if (noStore.has(path)) out['cache-control'] = 'no-store'
    res.writeHead(found.status, out)
    res.end(Buffer.from(await found.arrayBuffer()))
  })
  await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
  site = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port
})
test.afterAll(async () => {
  proxy.closeAllConnections()
  proxy.close()
  await srv.stop()
  rmSync(assets, { recursive: true, force: true })
})
test.beforeEach(() => noStore.clear())
test.use({ serviceWorkers: 'allow' })

const box = (page: Page) => page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
const said = (page: Page, text: string) => page.locator('.message.mine').getByText(text)

async function install(page: Page) {
  await page.goto(site + '/app/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}
async function signIn(page: Page, email: string) {
  await page.goto(site + '/app/#/signin')
  await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await expect.poll(() => srv.fake.mail.filter((m) => m.to === email).length).toBeGreaterThan(0)
  const code = /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(code)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await expect(page).toHaveURL(/#\/$/)
}
async function send(page: Page, text: string) {
  await page.goto(site + '/app/#/chat')
  await box(page).fill(text)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(page.locator('.message.theirs').getByText('أبشر').first()).toBeVisible({
    timeout: 10_000,
  })
}
async function logOut(page: Page) {
  await page.goto(site + '/app/#/account')
  await page.getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'سجّل الخروج من هذا الجهاز' }).click()
  await expect(page).toHaveURL(/#\/welcome/)
}
/** كل ما في مخابئ النطاق: اسم المخبأ والمسار ونص الرد. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const all: { cache: string; path: string; body: string }[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const url = new URL(request.url)
        const response = (await cache.match(request, { ignoreVary: true }))!
        all.push({ cache: name, path: url.pathname + url.search, body: await response.text() })
      }
    }
    return all
  })
/** ملف من ملفات البناء تحت /app/، عدا عامل الخدمة وقائمته. */
const isStaticFile = (path: string) => {
  if (path === '/app/') return true
  const file = join(built, path.replace(/^\/app\//, ''))
  return (
    path.startsWith('/app/') &&
    /\.(js|css|woff2|png|svg|webp|webmanifest)$/.test(path) &&
    !/\/(sw|precache)\.js$/.test(path) &&
    existsSync(file) &&
    statSync(file).isFile()
  )
}
const get = (page: Page, path: string, init?: RequestInit) =>
  page.evaluate(
    async ([url, options]) => {
      try {
        const response = await fetch(url as string, options as RequestInit)
        return { status: response.status, body: (await response.text()).slice(0, 200) }
      } catch {
        return { status: 0, body: '' }
      }
    },
    [site + path, init ?? {}] as const,
  )

test('لا يخزن إلا ملفات البناء: لا شركاء ولا جلسة ولا طلبات', async ({ page, context }) => {
  srv.fake.model = () => ({ reply: 'أبشر' })
  await install(page)
  await signIn(page, 'keep-a@example.com')
  await send(page, 'طلب سري للأول')
  const outside = [
    '/partner/v1/requests',
    '/partner/v1/session?token=abc',
    '/app/export.json',
    '/api/personal/snapshot',
    '/api/personal/health',
  ]
  for (const path of outside) expect((await get(page, path)).status, path).toBe(200)
  // أيقونة خارج التخزين المسبق تُحفظ عند أول طلب، أما برمز في الرابط فلا.
  await get(page, '/app/icons/icon-192.png')
  await get(page, '/app/icons/icon-512.png?session=abc')

  await expect
    .poll(async () => (await stored(page)).map((e) => e.path))
    .toContain('/app/icons/icon-192.png')
  const entries = await stored(page)
  expect(entries.filter((e) => !isStaticFile(e.path)).map((e) => e.path)).toEqual([])
  expect(entries.filter((e) => /PARTNER-SECRET|طلب سري للأول|keep-a@/.test(e.body))).toEqual([])

  await context.setOffline(true)
  // 'reload' يتخطى ذاكرة HTTP في المتصفح، فلا يبقى مصدر دون اتصال إلا مخابئ عامل الخدمة.
  for (const path of outside) expect((await get(page, path, { cache: 'reload' })).status, path).toBe(0)
})

test('يحترم no-store في التخزين المسبق وعند الطلب', async ({ page, context }) => {
  noStore.add('/app/brand/friend.webp')
  noStore.add('/app/icons/icon-192.png')
  await install(page)
  expect((await get(page, '/app/brand/friend.webp')).status).toBe(200)
  expect((await get(page, '/app/icons/icon-192.png')).status).toBe(200)
  const paths = (await stored(page)).map((e) => e.path)
  expect(paths).toContain('/app/')
  expect(paths).not.toContain('/app/brand/friend.webp')
  expect(paths).not.toContain('/app/icons/icon-192.png')

  // من يطلب no-store لا يأخذ من المخبأ.
  await context.setOffline(true)
  expect((await get(page, '/app/icons/mark.svg')).status).toBe(200)
  expect((await get(page, '/app/icons/mark.svg', { cache: 'no-store' })).status).toBe(0)
})

test('يقرأ من مخبأ التطبيق وحده، وينظف مخابئه القديمة دون غيرها', async ({ page }) => {
  await page.goto(site + '/partner/v1/blank')
  await page.evaluate(async () => {
    const other = await caches.open('tw-site-v1')
    await other.put('/app/icons/icon-192.png', new Response('POISON'))
    await other.put('/app/', new Response('POISON'))
    const old = await caches.open('tw-personal-1n4aci8')
    await old.put('/partner/v1/requests', new Response('PARTNER-SECRET'))
    await old.put('/app/icons/icon-192.png', new Response('OLD'))
  })
  await install(page)
  await expect
    .poll(() => page.evaluate(async () => (await caches.keys()).sort()))
    .toEqual([expect.stringMatching(/^tw-personal-/), 'tw-site-v1'])
  expect(await page.evaluate(() => caches.has('tw-personal-1n4aci8'))).toBe(false)
  const icon = await get(page, '/app/icons/icon-192.png')
  expect(icon.body).not.toContain('POISON')
  expect(icon.body).toContain('PNG')
})

test('الخروج دون اتصال: لا يبقى من الحساب شيء، وتنتهي جلسته عند العودة', async ({ page, context }) => {
  srv.fake.model = () => ({ reply: 'أبشر' })
  await install(page)
  await signIn(page, 'off-a@example.com')
  await send(page, 'طلب الحساب الأول')
  // تبويب ثانٍ مفتوح على الحساب نفسه.
  const second = await context.newPage()
  await second.goto(site + '/app/#/chat')
  await expect(said(second, 'طلب الحساب الأول')).toBeVisible()

  await context.setOffline(true)
  await logOut(page)
  await expect(page.getByText('خرجت من هذا الجهاز')).toBeVisible()
  await second.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(said(second, 'طلب الحساب الأول')).toHaveCount(0)
  await second.close()

  // يفتح من المخبأ دون اتصال، ولا أثر للحساب.
  await page.goto(site + '/app/#/chat')
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(said(page, 'طلب الحساب الأول')).toHaveCount(0)
  await page.goto(site + '/app/#/account')
  await expect(page.getByText('off•••')).toHaveCount(0)

  await context.setOffline(false)
  await expect.poll(async () => (await get(page, '/api/personal/snapshot')).status).toBe(401)
  await page.goto(site + '/app/#/chat')
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(said(page, 'طلب الحساب الأول')).toHaveCount(0)

  // حساب ثانٍ على الجهاز نفسه، ثم خروجه المعتاد.
  await signIn(page, 'off-b@example.com')
  await send(page, 'طلب الحساب الثاني')
  await expect(said(page, 'طلب الحساب الأول')).toHaveCount(0)
  await page.reload()
  await expect(said(page, 'طلب الحساب الثاني')).toBeVisible()
  await logOut(page)
  await page.goto(site + '/app/#/chat')
  await expect(box(page)).toBeVisible()
  await expect(said(page, 'طلب الحساب الثاني')).toHaveCount(0)
  const entries = await stored(page)
  expect(entries.filter((e) => !isStaticFile(e.path)).map((e) => e.path)).toEqual([])
  expect(entries.filter((e) => /طلب الحساب|off-[ab]@/.test(e.body))).toEqual([])
})
