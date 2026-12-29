/**
 * متصفح أمام الخادم الحقيقي (workerd): وسيط محلي على نطاق واحد معه خدمة شركاء،
 * يفرض no-store على ملفات يختارها الاختبار، ويؤخر ردًا بعينه متى طُلب.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { defaults, server, type Server } from './api.harness'

export const built = fileURLToPath(new URL('../../dist/personal-e2e-server', import.meta.url))
export const noStore = new Set<string>()
/** 'METHOD /path' ← وعد: ينفذ الخادم الطلب، ويتأخر وصول رده حتى يكتمل الوعد. */
export const holds = new Map<string, Promise<void>>()
export const held: string[] = []
/** مجلد بناء يقوم مقام المنشور تحت /app/، لاختبار الترقية من نسخة إلى نسخة على العنوان نفسه. */
export const deployed: { app: string | null } = { app: null }
/** يقطع الشبكة عن تحميل صفحة التطبيق من جديد (?v=) بعد ترقية العامل. */
export const outage = { reload: false, dropped: 0 }
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
export let srv: Server
export let site: string
let assets: string
let proxy: ReturnType<typeof createServer>
// كل اختبار عميل مستقل: الخادم يحدّ طلبات رمز الدخول لكل عنوان.
let client = 0

export function useRealServer() {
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
      if (outage.reload && path === '/app/' && req.url!.includes('v=')) {
        outage.dropped++
        return req.socket.destroy()
      }
      if (deployed.app && path.startsWith('/app/')) {
        const file = join(deployed.app, path.slice('/app/'.length) || 'index.html')
        if (!existsSync(file)) return res.writeHead(404).end()
        res.writeHead(200, {
          'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
          'cache-control': 'no-cache',
        })
        return res.end(readFileSync(file))
      }
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers))
        if (!['host', 'connection', 'content-length', 'accept-encoding'].includes(name))
          headers.set(name, String(value))
      if (req.headers.origin) headers.set('origin', upstream)
      headers.set('cf-connecting-ip', '10.0.' + (client >> 8) + '.' + (client & 255))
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
      const hold = holds.get(req.method + ' ' + path)
      if (hold) {
        held.push(req.method + ' ' + path)
        await hold
      }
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
  test.beforeEach(() => {
    client++
    deployed.app = null
    outage.reload = false
    outage.dropped = 0
    noStore.clear()
    holds.clear()
    held.length = 0
  })
}

export const box = (page: Page) => page.getByRole('textbox', { name: 'اكتب طلبك هنا…' })
export const said = (page: Page, text: string) => page.locator('.message.mine').getByText(text)

export async function install(page: Page) {
  await page.goto(site + '/app/')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}
export async function signIn(page: Page, email: string, submitted?: () => void) {
  await page.goto(site + '/app/#/signin')
  await page.getByRole('textbox', { name: 'البريد الإلكتروني' }).fill(email)
  await page.getByRole('button', { name: 'أرسل الرمز' }).click()
  await expect.poll(() => srv.fake.mail.filter((m) => m.to === email).length).toBeGreaterThan(0)
  const code = /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]
  await page.getByRole('textbox', { name: 'رمز الدخول' }).fill(code)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
  submitted?.()
  await page.getByRole('button', { name: 'ابدأ الآن' }).click()
  await expect(page).toHaveURL(/#\/$/)
}
export async function send(page: Page, text: string) {
  await page.goto(site + '/app/#/chat')
  await box(page).fill(text)
  await page.getByRole('button', { name: 'أرسل', exact: true }).click()
  await expect(page.locator('.message.theirs').getByText('أبشر').first()).toBeVisible({
    timeout: 10_000,
  })
}
