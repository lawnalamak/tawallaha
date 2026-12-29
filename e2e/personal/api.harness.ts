/**
 * يشغّل خادم التطبيق الحقيقي (workerd + Durable Objects) محليًا.
 * لا يوجد في الخادم أي مسار خاص بالاختبار؛ البريد وOpenAI يُعترضان عند خروجهما من الـworker.
 */
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare, Response as MfResponse, type Request as MfRequest } from 'miniflare'

const entry = fileURLToPath(new URL('../../server/personal/worker.ts', import.meta.url))
export const ORIGIN = 'https://tawallaha.com'

let script: Promise<string> | undefined
const bundle = () =>
  (script ??= build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'browser'],
    write: false,
    logLevel: 'silent',
  }).then((r) => r.outputFiles[0].text))

export type Mail = { to: string; subject: string; text: string; from: string }
export type Fake = {
  mail: Mail[]
  /** كل طلب خرج إلى OpenAI. */
  ai: { url: string; body: any }[]
  mailDown?: boolean
  aiDown?: boolean
  /** يقرر ما يجيب به النموذج المزيف حسب آخر رسالة. */
  model?: (message: string, data: any) => Partial<ModelAnswer>
  /** محرك الفهم وحده يتعطل بخطأ خادم. */
  engineDown?: boolean
  /** رد المسار الاحتياطي حين يتعثر محرك الفهم. */
  fallback?: () => Pick<ModelAnswer, 'role' | 'reply' | 'publicQuery' | 'language'>
}
export type ModelAnswer = {
  role: string
  reply: string
  publicQuery: string
  language: string
  taskOps: any[]
  intent: string
}

function answer(fake: Fake, data: any) {
  const made = fake.model?.(data.message, data) ?? {}
  const reply = made.reply ?? 'تمام، وصلتني.'
  const language = made.language ?? 'ar'
  return {
    language,
    dialect: null,
    intent: made.intent ?? 'request',
    goal: '',
    extracted: {},
    missing: [],
    confidence: 0.9,
    taskOps: made.taskOps ?? [],
    nextStep: 'reply',
    reply,
    actions: [],
    claims: [],
    route: { role: made.role ?? 'answer', language, reply, publicQuery: made.publicQuery ?? '' },
  }
}

const text = (value: string, annotations: any[] = []) => ({
  type: 'message',
  content: [{ type: 'output_text', text: value, annotations }],
})

async function outbound(fake: Fake, request: MfRequest): Promise<MfResponse> {
  const url = new URL(request.url)
  if (url.host === 'api.resend.com') {
    if (fake.mailDown) return new MfResponse('down', { status: 500 })
    const body = (await request.json()) as any
    fake.mail.push({
      to: body.to[0] ?? body.to,
      subject: body.subject,
      text: body.text,
      from: body.from,
    })
    return MfResponse.json({ id: 'mail_' + fake.mail.length })
  }
  if (url.host !== 'api.openai.com') return new MfResponse('blocked', { status: 599 })
  if (fake.aiDown) return new MfResponse('down', { status: 500 })
  if (url.pathname === '/v1/audio/transcriptions') {
    fake.ai.push({ url: url.pathname, body: 'audio' })
    return MfResponse.json({ text: 'أبي دهان لغرفتين في جدة' })
  }
  const body = (await request.json()) as any
  fake.ai.push({ url: url.pathname, body })
  if (body.tools?.some((t: any) => t.type === 'web_search'))
    return MfResponse.json({
      status: 'completed',
      output: [
        { type: 'web_search_call', status: 'completed' },
        text('محل تكييف في حي الصفا [المصدر](https://example-ac.sa/safa)', [
          { type: 'url_citation', url: 'https://example-ac.sa/safa' },
        ]),
      ],
    })
  if (body.text?.format?.name === 'concierge' && fake.fallback)
    return MfResponse.json({ status: 'completed', output: [text(JSON.stringify(fake.fallback()))] })
  if (body.text?.format?.name === 'respond') {
    if (fake.engineDown) return new MfResponse('down', { status: 500 })
    const data = JSON.parse(String(body.input).split('<data>\n')[1].split('\n</data>')[0])
    return MfResponse.json({ status: 'completed', output: [text(JSON.stringify(answer(fake, data)))] })
  }
  // وصف صورة أو ملف.
  return MfResponse.json({ status: 'completed', output: [text('صورة لجدار أبيض فيه تشقق')] })
}

export const defaults = {
  RESEND_API_KEY: 'test-mail-key',
  MAIL_FROM: 'Tawallaha <login@tawallaha.com>',
  OPENAI_API_KEY: 'test-ai-key',
  OPENAI_MODEL: 'test-model',
  ENABLE_SEARCH: 'on',
}

export async function server(
  bindings: Record<string, string> = defaults,
  /** مجلد ملفات حقيقي لتقديمه كما يفعل Cloudflare؛ بدونه يُستعمل بديل يعيد المسار. */
  options: { assets?: string } = {},
) {
  const fake: Fake = { mail: [], ai: [] }
  const mf = new Miniflare({
    modules: true,
    script: await bundle(),
    compatibilityDate: '2025-12-01',
    durableObjects: {
      ACCOUNTS: { className: 'PersonalAccount', useSQLite: true },
      GATES: { className: 'PersonalGate', useSQLite: true },
    },
    bindings,
    ...(options.assets
      ? {
          assets: {
            directory: options.assets,
            binding: 'ASSETS',
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
          },
        }
      : {
          serviceBindings: {
            ASSETS: (request: any) =>
              new MfResponse('asset:' + new URL(request.url).pathname, {
                headers: { 'content-type': 'text/html' },
              }),
          },
        }),
    outboundService: (request: MfRequest) => outbound(fake, request),
  })
  await mf.ready
  return { fake, mf, client: () => client(mf), stop: () => mf.dispose() }
}
export type Server = Awaited<ReturnType<typeof server>>

/** متصفح مبسط: يحتفظ بالكوكيز ويرسل ترويسات التطبيق. */
export function client(mf: Miniflare, ip = '203.0.113.' + Math.floor(Math.random() * 250)) {
  const jar = new Map<string, string>()
  let account: string | undefined
  async function call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    // Miniflare يحمل undici خاصًا به، فيُحوَّل النموذج إلى بايتات بترويسته.
    const form = body instanceof FormData ? new Response(body) : null
    const response = await mf.dispatchFetch(ORIGIN + '/api/personal' + path, {
      method,
      headers: {
        'x-tawallaha-client': 'personal',
        'cf-connecting-ip': ip,
        ...(account ? { 'x-tawallaha-account': account } : {}),
        ...(jar.size ? { cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') } : {}),
        ...(form ? { 'content-type': form.headers.get('content-type')! } : {}),
        ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: form ? await form.arrayBuffer() : body === undefined ? undefined : JSON.stringify(body),
    })
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      const [name, ...rest] = pair.split('=')
      const value = rest.join('=')
      if (value && !/max-age=0/i.test(cookie)) jar.set(name, value)
      else jar.delete(name)
    }
    const raw = await response.text()
    let json: any
    try {
      json = JSON.parse(raw)
    } catch {
      json = undefined
    }
    return { status: response.status, json, raw, headers: response.headers }
  }
  return {
    jar,
    call,
    get: (path: string, headers?: Record<string, string>) => call('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string>) =>
      call('POST', path, body ?? {}, headers),
    del: (path: string) => call('DELETE', path),
    use: (id: string | undefined) => (account = id),
  }
}
export type Client = ReturnType<typeof client>

export async function signIn(srv: Server, email: string, c: Client = srv.client()) {
  const start = await c.post('/auth/email/start', { email, lang: 'ar' })
  if (start.status !== 200) throw new Error('start ' + start.status + ' ' + start.raw)
  const code = /\d{6}/.exec(srv.fake.mail.filter((m) => m.to === email).at(-1)!.text)![0]
  const verified = await c.post('/auth/email/verify', { challengeId: start.json.challengeId, code })
  if (verified.status !== 200) throw new Error('verify ' + verified.status + ' ' + verified.raw)
  c.use(verified.json.account.id)
  return { c, account: verified.json.account }
}

export async function until<T>(get: () => Promise<T>, ok: (value: T) => boolean, ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await get()
    if (ok(value)) return value
    if (Date.now() > end) throw new Error('timeout: ' + JSON.stringify(value).slice(0, 2000))
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
