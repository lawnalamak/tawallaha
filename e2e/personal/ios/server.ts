/**
 * خادم تولاها الحقيقي (workerd محليًا) خلف HTTPS على 127.0.0.1 لفحوص تطبيق آيفون.
 * البريد يُعترض داخل الحارنس ولا يُرسل. `/__test/*` موجود هنا فقط لا في الخادم.
 * التشغيل: `npx tsx e2e/personal/ios/server.ts <port> [cert.pem key.pem]`
 * `/__test/whatsapp` يؤكد رمز الربط كما يمرره خادم واتساب (سر ورقم وهميان، ولا يُرسل شيء).
 * `/__test/hold?path=` يحبس رد أول طلب يبدأ بالمسار بعد أن ينفذه الخادم، حتى `/__test/release` (أو `?first=1` للأقدم وحده).
 * `/__test/fail?path=&status=` يرد على أول طلب يبدأ بالمسار بالحالة المطلوبة دون أن يبلغ الخادم.
 * `/__test/fetched` عدد طلبات المرفقات الخاصة التي بلغت الخادم.
 * دون شهادة (لينكس): HTTP على 127.0.0.1 وتُنزع سمة Secure من كوكي الحارنس وحده.
 * بالشهادة (محاكي آيفون): HTTPS كما هو.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { defaults, server } from '../api.harness'

const [port = '8787', cert, key] = process.argv.slice(2)
const secret = 'test-wa-secret'
const srv = await server({ ...defaults, WA_LINK_SECRET: secret, WA_NUMBER: '966500000000' })

let holding = ''
let failing: { path: string; status: number } | null = null
let fetched = 0
const held: (() => void)[] = []

/** رسالتا صاحب الرقم: الرمز ثم التأكيد. */
async function confirm(phone: string, code: string) {
  for (const text of [code, 'yes ' + code]) {
    const raw = JSON.stringify({ from: phone, text, at: Date.now() })
    const sent = await srv.mf.dispatchFetch(
      'https://tawallaha.com/api/personal/internal/whatsapp/verify',
      {
        method: 'POST',
        headers: {
          'x-tawallaha-signature': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex'),
        },
        body: raw,
      },
    )
    if (!sent.ok) throw new Error('whatsapp ' + sent.status)
  }
}

const handle = (request: IncomingMessage, response: ServerResponse) => {
  const chunks: Buffer[] = []
  request.on('data', (chunk) => chunks.push(chunk))
  request.on('end', () => {
    void (async () => {
      const url = new URL(request.url!, 'https://127.0.0.1')
      if (url.pathname === '/__test/code') {
        const mail = srv.fake.mail.filter((m) => m.to === url.searchParams.get('email')).at(-1)
        response.end(mail ? /\d{6}/.exec(mail.text)![0] : '')
        return
      }
      if (url.pathname.startsWith('/__test/')) {
        const value = (name: string) => url.searchParams.get(name) ?? ''
        if (url.pathname === '/__test/whatsapp') await confirm(value('phone'), value('code'))
        if (url.pathname === '/__test/hold') holding = value('path')
        if (url.pathname === '/__test/release')
          held.splice(0, Number(value('first')) || held.length).forEach((send) => send())
        if (url.pathname === '/__test/fail')
          failing = { path: value('path'), status: Number(value('status')) }
        const count = { '/__test/held': held.length, '/__test/fetched': fetched }[url.pathname]
        response.end(count === undefined ? '' : String(count))
        return
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(request.headers))
        if (
          !['host', 'connection', 'content-length', 'accept-encoding', 'expect', 'upgrade'].includes(
            name,
          )
        )
          headers.set(name, String(value))
      const body = Buffer.concat(chunks)
      if (url.pathname.startsWith('/api/personal/files/')) fetched++
      let refused = 0
      if (failing && url.pathname.startsWith(failing.path)) {
        refused = failing.status
        failing = null
      }
      const result = refused
        ? new Response('{}', { status: refused })
        : await srv.mf.dispatchFetch('https://tawallaha.com' + request.url, {
            method: request.method,
            headers: Object.fromEntries(headers),
            body: body.length ? body : undefined,
            redirect: 'manual',
          })
      const out: Record<string, string | string[]> = {}
      result.headers.forEach((value, name) => {
        if (!['set-cookie', 'content-encoding', 'transfer-encoding'].includes(name)) out[name] = value
      })
      const cookies = result.headers
        .getSetCookie()
        .map((cookie) => (cert ? cookie : cookie.replace('; Secure', '')))
      // مكتبة لينكس لا تقرأ الاسم بأحرف صغيرة؛ مكتبة آبل لا تفرّق.
      if (cookies.length) out['Set-Cookie'] = cookies
      const bytes = Buffer.from(await result.arrayBuffer())
      out['content-length'] = String(bytes.length)
      if (holding && url.pathname.startsWith(holding)) {
        holding = ''
        await new Promise<void>((send) => held.push(send))
      }
      response.writeHead(result.status, out)
      response.end(bytes)
    })().catch((error) => {
      console.error('harness', (error as Error).message)
      response.writeHead(599).end()
    })
  })
}

;(cert
  ? createHttps({ cert: readFileSync(cert), key: readFileSync(key!) }, handle)
  : createHttp(handle)
).listen(Number(port), '127.0.0.1', () => console.log('ready'))
