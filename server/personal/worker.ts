import { activity } from './admin-read.js'
/**
 * خادم تطبيق تولاها للأفراد. Worker مستقل لا يخدم إلا:
 *   /app/*  ·  /api/personal/*  ·  /.well-known/assetlinks.json
 * لا يمس الموقع ولا بوابة الشركاء ولا خدمة واتساب.
 */
import { z } from 'zod'
import { commandSchema } from '../../shared/contracts/personal/index.js'
import { PersonalAccount } from './account.js'
import { ask, empty, fail, json, sha256, type Env } from './env.js'
import { FILE_LIMIT } from './files.js'
import { PersonalGate } from './gate.js'
import { checkLink, inbound, LINK_COOKIE, linkEnabled, linkSchema, startLink } from './link.js'
import { canMail, sendCode } from './mail.js'
import { partnerMail, providersReady } from './partners.js'
import { app, assetLinks } from './static.js'

export { PersonalAccount, PersonalGate }

const API = '/api/personal'
const COOKIE = 'tw_s'
const hour = 3_600_000
const emailSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  lang: z.string().max(8).default('ar'),
})
const verifySchema = z.object({
  challengeId: z.string().regex(/^[\w-]{32}\.[\w-]{10,40}$/),
  code: z.string().regex(/^\d{6}$/),
})

async function body<T>(request: Request, schema: z.ZodType<T>, limit = 64_000) {
  const raw = await request.text()
  if (raw.length > limit) return null
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const cookies = (request: Request) =>
  new Map(
    (request.headers.get('cookie') ?? '').split(';').map((pair) => {
      const at = pair.indexOf('=')
      return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as const
    }),
  )
const sessionCookie = (value: string, age = 90 * 86_400) =>
  `${COOKIE}=${value}; Path=${API}; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`

function session(request: Request) {
  const [account, secret] = (cookies(request).get(COOKIE) ?? '').split('.')
  return secret && /^[0-9a-f-]{36}$/.test(account) ? { account, secret } : null
}

function device(request: Request) {
  const agent = request.headers.get('user-agent') ?? ''
  return (
    ['Android', 'iPhone', 'iPad', 'Windows', 'Mac', 'Linux'].find((name) => agent.includes(name)) ??
    'متصفح'
  )
}

const ip = async (request: Request) =>
  (await sha256('ip:' + (request.headers.get('cf-connecting-ip') ?? 'local'))).slice(0, 32)

async function allowed(env: Env, request: Request, bucket: string, max: number, window = hour) {
  const key = bucket + ':' + (await ip(request))
  return (await ask<{ ok: boolean }>(env.GATES, key, 'take', { max, window })).ok
}

/** يفتح جلسة للحساب ويعيد الكوكي. */
async function open(env: Env, request: Request, details: Record<string, unknown>) {
  const opened = await ask<{ secret: string; account: unknown }>(
    env.ACCOUNTS,
    String(details.account),
    'open',
    { ...details, device: device(request) },
  )
  return {
    account: opened.account,
    cookie: sessionCookie(details.account + '.' + opened.secret),
  }
}

const mask = (email: string) => {
  const [name, domain] = email.split('@')
  return name.slice(0, 2) + '•••@' + domain
}

async function startEmail(env: Env, request: Request) {
  const input = await body(request, emailSchema)
  if (!input) return fail(400, 'invalid')
  const { email, lang } = input
  const review = env.REVIEW_EMAIL?.trim().toLowerCase()
  const reviewer = email === review && /^\d{6}$/.test(env.REVIEW_CODE ?? '')
  if (!reviewer && !canMail(env)) return fail(422, 'email_unavailable')
  if (!(await allowed(env, request, 'start', 20))) return fail(429, 'throttled')

  const hashed = (await sha256('email:' + email)).slice(0, 32)
  const code = reviewer ? env.REVIEW_CODE! : sixDigits()
  const issued = await ask<{
    ok: boolean
    challengeId: string
    expiresAt: string
    resendAt: string
  }>(env.GATES, 'email:' + hashed, 'code.issue', {
    code,
    prefix: hashed,
    perHour: reviewer ? 20 : 5,
  })
  if (!issued.ok) return fail(429, 'throttled')
  if (!reviewer && !(await sendCode(env, email, code, lang))) {
    await ask(env.GATES, 'email:' + hashed, 'code.revoke', { challengeId: issued.challengeId })
    return fail(422, 'email_unavailable')
  }
  // يُحفظ العنوان مقنّعًا فقط، لمدة صلاحية الرمز.
  await ask(env.GATES, 'challenge:' + issued.challengeId, 'record.put', {
    value: { emailMasked: mask(email) },
    ttl: 11 * 60_000,
  })
  return json({
    challengeId: issued.challengeId,
    expiresAt: issued.expiresAt,
    resendAt: issued.resendAt,
  })
}

function sixDigits() {
  const value = new Uint32Array(1)
  do crypto.getRandomValues(value)
  while (value[0] >= 4_294_000_000)
  return String(value[0] % 1_000_000).padStart(6, '0')
}

async function verifyEmail(env: Env, request: Request) {
  const input = await body(request, verifySchema)
  if (!input) return fail(400, 'invalid')
  if (!(await allowed(env, request, 'verify', 60))) return fail(429, 'throttled')
  const identity = 'email:' + input.challengeId.split('.')[0]
  const checked = await ask<{ state: string; account: string; attemptsLeft?: number }>(
    env.GATES,
    identity,
    'code.check',
    input,
  )
  if (checked.state === 'expired') return fail(410, 'expired')
  if (checked.state === 'locked') return fail(429, 'locked')
  if (checked.state !== 'verified') return fail(400, 'invalid', { attemptsLeft: checked.attemptsLeft })
  const record = await ask<{ value: { emailMasked: string } | null }>(
    env.GATES,
    'challenge:' + input.challengeId,
    'record.get',
  )
  const opened = await open(env, request, {
    account: checked.account,
    identity,
    emailMasked: record.value?.emailMasked,
    reviewer:
      identity ===
      'email:' + (await sha256('email:' + env.REVIEW_EMAIL?.trim().toLowerCase())).slice(0, 32),
  })
  return json({ account: opened.account }, 200, { 'set-cookie': opened.cookie })
}

/** طلب يُنفَّذ داخل حساب صاحب الجلسة. */
async function inAccount(env: Env, request: Request, op: string, extra: object = {}) {
  const who = session(request)
  if (!who) return fail(401, 'auth')
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(who.account)).fetch(
    new Request('https://do/' + op, {
      method: 'POST',
      body: JSON.stringify({ ...extra, secret: who.secret }),
    }),
  )
}

const linkCookie = (value: string, age = 600) =>
  `${LINK_COOKIE}=${value}; Path=${API}/link; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`

async function beginLink(env: Env, request: Request) {
  if (!linkEnabled(env)) return fail(422, 'whatsapp_unavailable')
  const input = await body(request, linkSchema)
  if (!input) return fail(400, 'invalid')
  const shown = request.headers.get('x-tawallaha-account') || null
  let who = session(request)
  if (shown && shown !== who?.account) return fail(409, 'identity')
  let clearStale = false
  if (who) {
    const auth = await inAccount(env, request, 'canLink')
    if (!shown) {
      // A guest may start over only after the server confirms the cookie is dead.
      // Never sign out, attach to or displace a live session in another tab.
      if (auth.status !== 401) return fail(409, 'identity')
      who = null
      clearStale = true
    } else if (!auth.ok) return auth
  }
  const started = await startLink(
    env,
    input.phone,
    await ip(request),
    who ? await sha256(who.account + '.' + who.secret) : '',
  )
  if (started instanceof Response) return started
  const result = json(started.body, 200, { 'set-cookie': linkCookie(started.device) })
  if (clearStale) result.headers.append('set-cookie', sessionCookie('', 0))
  return result
}

async function linkStatus(env: Env, request: Request, linkId: string) {
  if (!linkEnabled(env) || request.headers.get('x-tawallaha-client') !== 'personal')
    return json({ state: 'expired' })
  const who = session(request)
  const status = await checkLink(
    env,
    linkId,
    cookies(request).get(LINK_COOKIE) ?? '',
    who ? await sha256(who.account + '.' + who.secret) : '',
  )
  if (status.state !== 'verified') return json(status)
  const identity = 'phone:' + (await sha256('phone:' + status.phone)).slice(0, 32)
  if (who)
    return inAccount(env, request, 'attach', { identity, verifiedPhone: status.phone, phoneMasked: '•••• ' + status.phone.slice(-4) })
  const { account } = await ask<{ account: string }>(env.GATES, identity, 'account')
  const opened = await open(env, request, {
    account,
    identity,
    verifiedPhone: status.phone, phoneMasked: '•••• ' + status.phone.slice(-4),
  })
  return json({ state: 'verified', account: opened.account }, 200, { 'set-cookie': opened.cookie })
}

async function upload(env: Env, request: Request) {
  const who = session(request)
  if (!who) return fail(401, 'auth')
  if (Number(request.headers.get('content-length') ?? 0) > FILE_LIMIT + 64_000)
    return fail(413, 'too_large')
  const form = await request.formData().catch(() => null)
  const id = form?.get('id')
  const file = form?.get('file')
  if (typeof id !== 'string' || !file || typeof file === 'string') return fail(400, 'invalid')
  if (!/^[\w-]{8,64}$/.test(id)) return fail(400, 'invalid')
  if (file.size > FILE_LIMIT) return fail(413, 'too_large')
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(who.account)).fetch(
    new Request('https://do/upload', {
      method: 'POST',
      headers: {
        'x-secret': who.secret,
        'x-account': encodeURIComponent(request.headers.get('x-tawallaha-account') ?? ''),
        'x-id': id,
        'x-name': encodeURIComponent(file.name),
        'x-mime': encodeURIComponent(file.type),
      },
      body: await file.arrayBuffer(),
    }),
  )
}

async function api(env: Env, request: Request, path: string): Promise<Response> {
  const method = request.method
  // طلب من خادم لخادم: يحميه التوقيع لا الكوكي ولا ترويسة التطبيق.
  if (method === 'POST' && path === '/internal/whatsapp/verify') return inbound(env, request)
  if (method !== 'GET') {
    // لا CORS: ترويسة خاصة لا يرسلها أصل آخر دون إذن، ومطابقة الأصل إن وُجد.
    const origin = request.headers.get('origin')
    if (
      request.headers.get('x-tawallaha-client') !== 'personal' ||
      (origin && origin !== new URL(request.url).origin)
    )
      return fail(403, 'forbidden')
  }
  if (method === 'GET' && path.startsWith('/files/'))
    return inAccount(env, request, 'file', { id: path.slice('/files/'.length) })
  if (method === 'GET' && path.startsWith('/link/'))
    return linkStatus(env, request, path.slice('/link/'.length))
  const route = method + ' ' + path
  switch (route) {
    case 'POST /link':
      return beginLink(env, request)
    case 'POST /attachments':
      return upload(env, request)
    case 'POST /commands': {
      if (!session(request)) return fail(401, 'auth')
      const command = await body(request, commandSchema)
      if (!command) return fail(400, 'invalid')
      return inAccount(env, request, 'command', {
        command,
        account: request.headers.get('x-tawallaha-account'),
      })
    }
    case 'GET /health':
      return json({
        ok: true,
        email: canMail(env),
        ai: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
        whatsapp: linkEnabled(env),
        providers: await providersReady(env),
      })
    case 'POST /auth/email/start':
      return startEmail(env, request)
    case 'POST /auth/email/verify':
      return verifyEmail(env, request)
    case 'GET /snapshot':
      return inAccount(env, request, 'snapshot')
    case 'DELETE /session':
    case 'DELETE /account': {
      // لا خروج ولا حذف إلا لحساب سمّاه الطلب، وهو المعروض في الواجهة.
      const account = request.headers.get('x-tawallaha-account')
      if (!account) return fail(409, 'identity')
      const removing = path === '/account'
      const done = await inAccount(env, request, removing ? 'destroy' : 'logout', { account })
      // جلسة منتهية: لا حذف تمّ فلا يُدّعى، أما الخروج فحاصل.
      if (!done.ok && (removing || done.status !== 401)) return done
      return empty({ 'set-cookie': sessionCookie('', 0) })
    }
  }
  return fail(404, 'unknown')
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    try {
      if (request.method === 'GET' && request.url === 'https://tawallaha.internal/admin-activity')
        return await activity(env, request.headers.get("x-tw-contact") ?? undefined)
      if (url.origin === 'https://tawallaha.internal' && url.pathname === '/partner-code')
        return await partnerMail(env, request)
      if (url.pathname.startsWith(API + '/'))
        return await api(env, request, url.pathname.slice(API.length))
      if (url.pathname === '/app' || url.pathname.startsWith('/app/')) return await app(env, request)
      if (url.pathname === '/.well-known/assetlinks.json') return assetLinks(env)
      return fail(404, 'unknown')
    } catch (error) {
      // اسم الخطأ فقط: الرسائل قد تحمل بيانات المستخدم.
      console.error('personal_api_error', (error as Error).name)
      return fail(500, 'server')
    }
  },
}
