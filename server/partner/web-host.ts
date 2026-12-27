import { partnerPortalObject } from './durable-object'
import { bindingSource, type Binding } from './binding'
import { bindingRegistry } from './registry'
import { resendMailer } from './resend'
import { emailMailer, type SendEmail } from './mail'

const origin = 'https://tawallaha.com'
const root = '/partners/portal'
type Fetcher = { fetch(request: Request): Promise<Response> }
interface Env {
  ASSETS: Fetcher
  PARTNER_PORTAL: { idFromName(key: string): unknown; get(id: unknown): Fetcher }
  PARTNER_SECRET?: string
  PARTNER_MAIL_FROM?: string
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  EMAIL?: SendEmail
  PARTNER_REQUESTS?: Binding
  PARTNER_REGISTRY?: Binding
  AUTH_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> }
}

export class PartnerPortal extends partnerPortalObject<Env>(env => ({
  origins: [origin],
  secret: env.PARTNER_SECRET ?? '',
  requests: bindingSource(env.PARTNER_REQUESTS),
  registry: env.PARTNER_REGISTRY ? bindingRegistry(env.PARTNER_REGISTRY) : undefined,
  mailer: env.RESEND_API_KEY
    ? resendMailer(env.RESEND_API_KEY, env.MAIL_FROM)
    : emailMailer(env.EMAIL, env.PARTNER_MAIL_FROM),
})) {}

const unavailable = () => Response.json({error:'unavailable'}, {status:503,headers:{'cache-control':'no-store'}})

async function api(req: Request, env: Env, path: string) {
  if (!env.PARTNER_SECRET || env.PARTNER_SECRET.length < 32) return unavailable()
  if (req.method !== 'GET' && req.headers.get('origin') !== origin)
    return Response.json({error:'forbidden'}, {status:403})
  const mailReady = Boolean((env.RESEND_API_KEY && env.MAIL_FROM) || (env.EMAIL && env.PARTNER_MAIL_FROM))
  if (req.method === 'GET' && path === '/partner/v1/availability')
    return Response.json({email:mailReady && !!env.PARTNER_REGISTRY && !!env.AUTH_LIMIT},
      {headers:{'cache-control':'no-store'}})
  if (path.startsWith('/partner/v1/auth/')) {
    const ip = req.headers.get('cf-connecting-ip')
    if (!ip || !env.AUTH_LIMIT || !mailReady || !env.PARTNER_REGISTRY) return unavailable()
    if (!(await env.AUTH_LIMIT.limit({key:ip})).success)
      return Response.json({error:'rate_limited'}, {status:429})
  }
  const headers = new Headers()
  for (const name of ['cf-connecting-ip','origin','content-type','content-length','user-agent','x-partner-identity','idempotency-key']) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }
  const cookies = (req.headers.get('cookie') || '').split(';').map(s => s.trim())
    .filter(s => /^tw_partner(_flow)?=/.test(s))
  if (cookies.length) headers.set('cookie', cookies.join('; '))
  const ns = env.PARTNER_PORTAL
  return ns.get(ns.idFromName('portal-v1')).fetch(new Request(req,{headers}))
}

export default {
  async fetch(req: Request, env: Env) {
    const {origin: host, pathname: path} = new URL(req.url)
    const missing = () => new Response(null, {status:404})
    if (host !== origin) return missing()
    if (path.startsWith('/partner/v1/')) {
      try { return await api(req, env, path) } catch { return unavailable() }
    }
    if (!['GET','HEAD'].includes(req.method)) return missing()
    if (path === root) return Response.redirect(origin+root+'/',308)
    if (path !== root+'/' && !/^\/partners\/portal\/assets\/[\w.-]+\.(js|css|woff2?|webp|png|svg)$/.test(path)) return missing()
    const asset = await env.ASSETS.fetch(new Request(origin+path,{method:req.method}))
    const headers = new Headers(asset.headers)
    headers.set('cache-control','no-store')
    headers.set('referrer-policy','no-referrer')
    headers.set('x-content-type-options','nosniff')
    headers.set('x-robots-tag','noindex, nofollow')
    headers.set('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    return new Response(asset.body, {status:asset.status, headers})
  },
}
