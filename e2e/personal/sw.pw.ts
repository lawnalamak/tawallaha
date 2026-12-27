/**
 * عامل الخدمة مفعّل، أمام الخادم الحقيقي (workerd) على نطاق واحد معه خدمة شركاء.
 * الوسيط المحلي يضيف /partner/v1 ويفرض no-store على ملفات يختارها الاختبار.
 */
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  box,
  built,
  install,
  noStore,
  said,
  send,
  signIn,
  site,
  srv,
  useRealServer,
} from './real.harness'

useRealServer()
test.use({ serviceWorkers: 'allow' })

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
  expect((await get(page, '/app/icons/favicon.png')).status).toBe(200)
  expect((await get(page, '/app/icons/favicon.png', { cache: 'no-store' })).status).toBe(0)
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
