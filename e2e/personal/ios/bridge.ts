/**
 * الجانب الأصلي أمام WebKit: bridge.js الحقيقي ونواة Swift الحقيقية (bridge-host) وحزمة الويب
 * المضمّنة. المستبدل وحده غلاف WKWebView. يشترك فيه ios.spec.ts وaccounts.spec.ts.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { BrowserContext } from '@playwright/test'

export const root = fileURLToPath(new URL('../../..', import.meta.url))
const ios = root + 'src/portals/personal/ios/'
export const ORIGIN = 'https://app.tawallaha.test'
const bridge = readFileSync(ios + 'Tawallaha/bridge.js', 'utf8')

/** طلب على خادم الحارنس نفسه (`/__test/*`)، دون المرور بالتطبيق. */
export const harness = (path: string) =>
  new Promise<string>((resolve, reject) => {
    get(process.env.TW_SERVER + path, (response) => {
      let body = ''
      response.on('data', (chunk) => (body += chunk))
      response.on('end', () => resolve(body))
    }).on('error', reject)
  })

export function startHost() {
  const host: ChildProcess = spawn(process.env.TW_BRIDGE_HOST!, [], {
    env: {
      ...process.env,
      TW_WEB: ios + 'web',
      // ما يحفظه التطبيق على الجهاز، خاص بكل تشغيل.
      TW_MARKER: mkdtempSync(tmpdir() + '/tw-marker-') + '/departure-unconfirmed',
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const waiting = new Map<number, (value: any) => void>()
  let next = 0
  createInterface({ input: host.stdout! }).on('line', (line) => {
    const output = JSON.parse(line)
    waiting.get(output.id)!(output)
  })
  const ask = (input: object) =>
    new Promise<any>((resolve) => {
      waiting.set(++next, resolve)
      host.stdin!.write(JSON.stringify({ ...input, id: next }) + '\n')
    })
  /** ما يصل الصفحة من الجانب الأصلي، لفحص أن الكوكي لا يمر. */
  const replies: any[] = []
  /** حالة كل مرفق خاص طلبت الصفحة عرضه. */
  const loads: { path: string; status: number }[] = []
  /** دون اتصال: يفشل الطلب الأصلي كما يفعل URLSession، ولا يصل الخادم. */
  const network = { up: true }

  async function native(context: BrowserContext) {
    await context.exposeFunction('__native', async (message: unknown) => {
      if (!network.up) return { error: 'network' }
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
      const { pathname } = new URL(route.request().url())
      if (pathname.startsWith('/api/')) loads.push({ path: pathname, status: value.status })
      await route.fulfill({
        status: value.status,
        headers: value.headers,
        body: Buffer.from(value.body, 'base64'),
      })
    })
    // لا يخرج من الاختبار طلب إلى أي مكان آخر.
    await context.route(/^https?:\/\/(?!app\.tawallaha\.test)/, (route) => route.abort())
  }

  /** إغلاق التطبيق وفتحه. */
  const reopen = () => ask({ op: 'reopen' })

  return { native, replies, loads, network, reopen, stop: () => host.kill() }
}
