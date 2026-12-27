/**
 * The Resend mailer, the provider the Individuals app sends its codes through. Nothing is sent:
 * the provider is a function here, or an interceptor around the local runtime.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare, Response as RuntimeResponse } from 'miniflare'
import { createPartnerApi } from './api'
import { memoryStore } from './memory-store'
import { resendMailer } from './resend'
import { EMAIL_A, fakeData, fakeRegistry, ORIGIN } from './testing'

const KEY = 'test-mail-key'
const FROM = 'Tawallaha <login@tawallaha.com>'
const message = { to: EMAIL_A, code: '482913', expiresAt: new Date().toISOString() }

type Sent = { url: string; init: RequestInit; body: Record<string, any> }

function provider(answer: () => Response | Promise<Response> = () => Response.json({ id: 'em_1' })) {
  const calls: Sent[] = []
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) })
    return answer()
  }
  return { calls, fetch: fetcher }
}

test('sends one Arabic message the way the Individuals app reaches Resend', async () => {
  const resend = provider()
  await resendMailer(KEY, FROM, { fetch: resend.fetch }).sendCode(message)
  assert.equal(resend.calls.length, 1)
  const [{ url, init, body }] = resend.calls
  assert.equal(url, 'https://api.resend.com/emails')
  assert.equal(init.method, 'POST')
  assert.equal(init.redirect, 'manual')
  assert.deepEqual(init.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer ' + KEY,
  })
  assert.deepEqual([body.from, body.to], [FROM, [EMAIL_A]])
  assert.match(body.subject, /رمز الدخول/)
  assert.equal(body.subject.includes(message.code), false)
  assert.match(body.text, /482913/)
  assert.match(body.html, /dir="rtl"[\s\S]*482913/)
  assert.equal(/https?:/.test(body.text + body.html), false)
})

test('a bare sender address is accepted too', async () => {
  const resend = provider()
  await resendMailer(KEY, 'login@tawallaha.com', { fetch: resend.fetch }).sendCode(message)
  assert.equal(resend.calls[0].body.from, 'login@tawallaha.com')
})

test('without a key or a proper sender nothing is called', async () => {
  const resend = provider()
  for (const [key, from] of [
    [undefined, FROM],
    ['  ', FROM],
    [KEY, undefined],
    [KEY, 'Tawallaha'],
    [KEY, 'Tawallaha <not-an-address>'],
    [KEY, 'Tawallaha <login@tawallaha.com>\r\nBcc: x@demo.example'],
  ])
    await assert.rejects(resendMailer(key, from, { fetch: resend.fetch }).sendCode(message), {
      message: 'mail is not configured',
    })
  assert.equal(resend.calls.length, 0)
})

const failures: [string, () => Response | Promise<Response>][] = [
  ['an error status', () => new Response(`bad ${EMAIL_A} 482913 ${KEY}`, { status: 422 })],
  ['a server fault', () => Response.json({ id: 'em_1' }, { status: 500 })],
  ['a redirect', () => new Response(null, { status: 302, headers: { location: '/' } })],
  ['an answer with no id', () => Response.json({})],
  ['a page instead of an answer', () => new Response('<html>ok</html>')],
  ['a lost connection', () => Promise.reject(Error(`connect ${EMAIL_A} ${KEY}`))],
]

for (const [name, answer] of failures)
  test(`${name} is a failure that repeats neither code, address nor key`, async () => {
    const mailer = resendMailer(KEY, FROM, { fetch: provider(answer).fetch })
    await assert.rejects(mailer.sendCode(message), (error: Error) => {
      assert.equal(error.message, 'the code could not be sent')
      return true
    })
  })

test('a provider that never answers is given up on', async () => {
  const silent = (_url: string, init: RequestInit) =>
    new Promise<Response>((_, reject) =>
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
    )
  // The timer behind the signal does not keep Node alive by itself.
  const alive = setTimeout(() => {}, 5000)
  const mailer = resendMailer(KEY, FROM, { fetch: silent, timeoutMs: 30 })
  await assert.rejects(mailer.sendCode(message), { message: 'the code could not be sent' })
  clearTimeout(alive)
})

test('through the API a refused message leaves no code and no session', async () => {
  const resend = provider(() => new Response('down', { status: 500 }))
  const store = memoryStore(fakeData(Date.now()))
  const api = createPartnerApi({
    store,
    requests: fakeRegistry(Date.now),
    mailer: resendMailer(KEY, FROM, { fetch: resend.fetch }),
    origins: [ORIGIN],
    secret: 'test-only-secret',
  })
  const response = await api.handle(
    new Request(`${ORIGIN}/partner/v1/auth/email/start`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL_A }),
    }),
  )
  assert.equal(response.status, 503)
  assert.equal(resend.calls.length, 1)
  assert.deepEqual([store.data().challenges, store.data().sessions], [{}, {}])
})

test('inside the Workers runtime it reaches only the provider, which here is an interceptor', async () => {
  const bundled = await build({
    stdin: {
      contents: `
        import { resendMailer } from './resend'
        export default {
          async fetch(_request, env) {
            try {
              await resendMailer(env.RESEND_API_KEY, env.MAIL_FROM).sendCode({
                to: '${EMAIL_A}', code: '482913', expiresAt: new Date().toISOString(),
              })
              return new Response('sent')
            } catch (error) {
              return new Response(error.message, { status: 502 })
            }
          },
        }`,
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    write: false,
  })
  const seen: string[] = []
  let status = 200
  const runtime = new Miniflare({
    modules: true,
    script: bundled.outputFiles[0].text,
    compatibilityDate: '2025-12-01',
    bindings: { RESEND_API_KEY: KEY, MAIL_FROM: FROM },
    async outboundService(request: {
      method: string
      url: string
      headers: Headers | { get(name: string): string | null }
    }) {
      seen.push(`${request.method} ${request.url} ${request.headers.get('authorization')}`)
      return new RuntimeResponse(JSON.stringify({ id: 'em_1' }), { status })
    },
  })
  try {
    const ok = await runtime.dispatchFetch('https://portal.test/')
    assert.deepEqual([ok.status, await ok.text()], [200, 'sent'])
    status = 500
    const failed = await runtime.dispatchFetch('https://portal.test/')
    assert.deepEqual([failed.status, await failed.text()], [502, 'the code could not be sent'])
    assert.deepEqual(seen, Array(2).fill(`POST https://api.resend.com/emails Bearer ${KEY}`))
  } finally {
    await runtime.dispose()
  }
})
