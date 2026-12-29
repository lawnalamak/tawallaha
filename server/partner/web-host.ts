import { directory, activity, lastProof } from './admin-read'
import { remotePhone, phoneStatus } from './remote-phone'
import { portalSource, exchange, cleanInvites } from './opportunities'
import { partnerPortalObject } from './durable-object'
import { bindingSource, type Binding } from './binding'
import { bindingPhone } from './phone'
import { bindingRegistry } from './registry'
import { resendMailer } from './resend'
import { emailMailer, type SendEmail } from './mail'

const origin = 'https://tawallaha.com'
const root = '/partners/portal'
type Fetcher = { fetch(request: Request): Promise<Response> }
interface Env {
  ASSETS: Fetcher
  PERSONAL?: Fetcher
  PARTNER_PORTAL: { idFromName(key: string): unknown; get(id: unknown): Fetcher }
  PARTNER_SECRET?: string
  PARTNER_MAIL_FROM?: string
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  EMAIL?: SendEmail
  PARTNER_REQUESTS?: Binding
  PARTNER_REGISTRY?: Binding
  PARTNER_PHONE?: Binding
  PARTNER_PHONE_SECRET?: string
  PARTNER_OTP?: string
  AUTH_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> }
}

const phoneService = (env: Env) =>
  env.PARTNER_OTP === 'on' && env.AUTH_LIMIT
    ? env.PARTNER_PHONE ?? remotePhone(env.PARTNER_PHONE_SECRET)
    : undefined

export class PartnerPortal extends partnerPortalObject<Env>((env, storage) => ({
  origins: [origin],
  secret: env.PARTNER_SECRET ?? '',
  requests: env.PARTNER_REQUESTS ? bindingSource(env.PARTNER_REQUESTS) : portalSource(storage),
  portalOffers: !env.PARTNER_REQUESTS,
  registry: env.PARTNER_REGISTRY ? bindingRegistry(env.PARTNER_REGISTRY) : undefined,
  phone: ((service) => service
    ? { proofs: bindingPhone(service, { codes: true, timeoutMs: 14000 }), home: origin + root + '/' }
    : undefined)(phoneService(env)),
  mailer: env.PERSONAL
    ? {
        async sendCode({ to, code }) {
          const res = await env.PERSONAL!.fetch(
            new Request('https://tawallaha.internal/partner-code', {
              method: 'POST',
              body: JSON.stringify({ to, code }),
              signal: AbortSignal.timeout(10000),
            }),
          )
          if (!res.ok) throw Error('mail unavailable')
        },
      }
    : env.RESEND_API_KEY
      ? resendMailer(env.RESEND_API_KEY, env.MAIL_FROM)
      : emailMailer(env.EMAIL, env.PARTNER_MAIL_FROM),
})) {
  override async fetch(req: Request) {
    if (req.method === 'POST' && req.url === 'https://tawallaha.internal/admin-voice') {
      const input = await req.json() as Record<string, unknown>
      if (typeof input.operator !== 'string' || !input.operator) return unavailable()
      return Response.json(this.room.operator(input.operator, input), { headers: { 'cache-control':'no-store' } })
    }
    if (req.method === 'GET' && req.url === 'https://tawallaha.internal/admin-proof')
      return lastProof(this.ctx.storage, this.env.PARTNER_SECRET, this.env.PARTNER_PHONE_SECRET, req.headers.get('x-tw-contact') ?? '')
    if (req.method === 'GET' && req.url === 'https://tawallaha.internal/admin-partners')
      return directory(this.ctx.storage, this.env.PARTNER_SECRET, req.headers.get("x-tw-contact") ?? undefined, this.env.PARTNER_PHONE_SECRET)
    if (req.url === 'https://tawallaha.internal/opportunities' && req.method === 'POST') {
      const result = await exchange(this.ctx.storage, await req.json())
      await this.cleanWithin(Date.now() + 3600000)
      return result
    }
    return super.fetch(req)
  }
  override async alarm() {
    await super.alarm()
    const next = await cleanInvites(this.ctx.storage)
    if (Number.isFinite(next)) await this.cleanWithin(next)
  }
}

const unavailable = () =>
  Response.json({ error: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } })

async function api(req: Request, env: Env, path: string) {
  if (!env.PARTNER_SECRET || env.PARTNER_SECRET.length < 32) return unavailable()
  if (req.method !== 'GET' && req.headers.get('origin') !== origin)
    return Response.json({ error: 'forbidden' }, { status: 403 })
  const mailReady = Boolean(
    env.PERSONAL || (env.RESEND_API_KEY && env.MAIL_FROM) || (env.EMAIL && env.PARTNER_MAIL_FROM),
  )
  if (req.method === 'GET' && path === '/partner/v1/phone/availability' && !env.PARTNER_PHONE) {
    const service = phoneService(env)
    const status = service ? await phoneStatus(service) : 'disabled'
    const ready = status === 'ready'
    return Response.json(ready ? { enabled: true, code: true } : { enabled: false }, {
      headers: { 'cache-control': 'no-store', 'x-tawallaha-phone': status },
    })
  }
  if (req.method === 'GET' && path === '/partner/v1/availability') {
    const ready = env.PERSONAL
      ? (
          await env.PERSONAL.fetch(
            new Request('https://tawallaha.internal/partner-code', {
              signal: AbortSignal.timeout(2500),
            }),
          )
        ).ok
      : mailReady
    return Response.json(
      { email: ready && !!env.AUTH_LIMIT },
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  const emailRoute = path.startsWith('/partner/v1/auth/')
  if (emailRoute || (path.startsWith('/partner/v1/phone/') && req.method !== 'GET')) {
    const ip = req.headers.get('cf-connecting-ip')
    if (!ip || !env.AUTH_LIMIT || (emailRoute && !mailReady)) return unavailable()
    // Receipt checks must not use up the allowance for submitting a code.
    const key = path === '/partner/v1/phone/code/status' ? 'receipt:' + ip : ip
    if (!(await env.AUTH_LIMIT.limit({ key })).success)
      return Response.json({ error: 'rate_limited' }, { status: 429 })
  }
  const headers = new Headers()
  for (const name of [
    'cf-connecting-ip',
    'origin',
    'content-type',
    'content-length',
    'user-agent',
    'x-partner-identity',
    'idempotency-key',
  ]) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }
  const cookies = (req.headers.get('cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => /^tw_partner(_flow)?=/.test(s))
  if (cookies.length) headers.set('cookie', cookies.join('; '))
  const ns = env.PARTNER_PORTAL
  return ns.get(ns.idFromName('portal-v1')).fetch(new Request(req, { headers }))
}

export default {
  async fetch(req: Request, env: Env) {
    const { origin: host, pathname: path } = new URL(req.url)
    const missing = () => new Response(null, { status: 404 })
    if (req.method === 'GET' && host === 'https://tawallaha.internal') {
      if (req.url === host + '/admin-partners' || req.url === host + '/admin-proof') {
        const ns = env.PARTNER_PORTAL
        return ns.get(ns.idFromName('portal-v1')).fetch(req)
      }
      if (req.url === host + '/admin-channel') return activity(env.PARTNER_PHONE_SECRET, req.headers.get("x-tw-contact") ?? undefined)
    }
    // Only the service binding can reach this host. Never proxy a browser-supplied URL.
    if (
      host === 'https://tawallaha.internal' &&
      env.PARTNER_SECRET &&
      env.PARTNER_SECRET.length >= 32 &&
      !env.PARTNER_REQUESTS
    ) {
      if (req.url === 'https://tawallaha.internal/admin-voice' && req.method === 'POST') {
        const ns = env.PARTNER_PORTAL
        return ns.get(ns.idFromName('portal-v1')).fetch(req)
      }
      if (path === '/ready') return Response.json({ offers: !!env.PERSONAL && !!env.AUTH_LIMIT })
      if (path === '/opportunities' && req.method === 'POST') {
        const ns = env.PARTNER_PORTAL
        return ns.get(ns.idFromName('portal-v1')).fetch(req)
      }
    }
    if (host !== origin) return missing()
    if (path.startsWith('/partner/v1/')) {
      try {
        return await api(req, env, path)
      } catch {
        return unavailable()
      }
    }
    if (!['GET', 'HEAD'].includes(req.method)) return missing()
    // Keep legacy #login and #join bookmarks. A fragment, if present, survives this redirect.
    // Do not copy a user-controlled query into the portal.
    if (path === '/partners' || path === '/partners/') {
      return new Response(null, {
        status: 302,
        headers: { location: origin + root + '/', 'cache-control': 'no-store' },
      })
    }
    if (path === root) return Response.redirect(origin + root + '/', 308)
    const installFile = path === root + '/manifest.webmanifest' ? 'application/manifest+json'
      : path === root + '/sw.js' ? 'text/javascript' : undefined
    if (
      !installFile && path !== root + '/' &&
      !/^\/partners\/portal\/assets\/[\w.-]+\.(js|css|woff2?|webp|png|svg)$/.test(path)
    )
      return missing()
    const asset = await env.ASSETS.fetch(new Request(origin + path, { method: req.method }))
    const headers = new Headers(asset.headers)
    if (installFile && asset.ok) headers.set('content-type', installFile + '; charset=utf-8')
    headers.set('cache-control', 'no-store')
    // Keep same-origin POSTs identifiable without forwarding invitation paths or query strings.
    headers.set('referrer-policy', 'strict-origin')
    headers.set('x-content-type-options', 'nosniff')
    headers.set('x-robots-tag', 'noindex, nofollow')
    headers.set(
      'content-security-policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    return new Response(asset.body, { status: asset.status, headers })
  },
}
