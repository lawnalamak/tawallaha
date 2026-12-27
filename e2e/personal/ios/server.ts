/**
 * خادم تولاها الحقيقي (workerd محليًا) خلف HTTPS على 127.0.0.1 لفحوص تطبيق آيفون.
 * البريد يُعترض داخل الحارنس ولا يُرسل. `/__test/*` موجود هنا فقط لا في الخادم.
 * التشغيل: `npx tsx e2e/personal/ios/server.ts <port> [cert.pem key.pem]`
 * دون شهادة (لينكس): HTTP على 127.0.0.1 وتُنزع سمة Secure من كوكي الحارنس وحده.
 * بالشهادة (محاكي آيفون): HTTPS كما هو.
 */
import { readFileSync } from 'node:fs'
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { server } from '../api.harness'

const [port = '8787', cert, key] = process.argv.slice(2)
const srv = await server()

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
      const headers = new Headers()
      for (const [name, value] of Object.entries(request.headers))
        if (
          !['host', 'connection', 'content-length', 'accept-encoding', 'expect', 'upgrade'].includes(
            name,
          )
        )
          headers.set(name, String(value))
      const body = Buffer.concat(chunks)
      const result = await srv.mf.dispatchFetch('https://tawallaha.com' + request.url, {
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
