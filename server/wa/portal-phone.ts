import { reportSenderHealth } from './sender-health.js'
import * as accounts from './accounts.js'
import { networkOn } from './network.js'
import { otpOn, trustedSender } from './partner-otp.js'
import { phoneRoute } from './partner-phone.js'
import { authentic, payload, phoneOperation, phoneOrigin, phonePrefix, validKey } from '../../shared/phone-transport.js'
import type { Environment } from './worker.js'

const hidden = () => new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })

// Local readiness only. Never send a paid template or print secrets during a probe.
// Mirrors the audience and credential gates used by the chat room before Graph.
function senderConfigured(env: Environment, now = Date.now()) {
  const audience = env.AUDIENCE === 'public'
    ? Date.parse(env.PUBLIC_FROM ?? '') <= Math.floor(now / 1000) * 1000
    : (!env.AUDIENCE || env.AUDIENCE === 'allowlist') &&
      env.PILOT_SENDERS?.split(',').some((n) => /^[1-9]\d{7,14}$/.test(n.trim()))
  return Boolean(
    audience &&
    env.CHATS &&
    /^[1-9]\d{0,31}$/.test(env.WABA_ID ?? '') &&
    /^v\d{1,3}\.\d+$/.test(env.GRAPH_VERSION ?? '') &&
    env.OPENAI_API_KEY?.trim() &&
    env.WA_ACCESS_TOKEN?.trim() &&
    env.META_APP_SECRET?.trim() &&
    env.WA_VERIFY_TOKEN?.trim(),
  )
}

export async function portalPhone(
  req: Request, env: Environment, raw: ArrayBuffer | null,
  ctx?: { waitUntil(work: Promise<unknown>): void },
) {
  const url = new URL(req.url)
  const secret = env.PARTNER_PHONE_SECRET
  const action = url.pathname.slice(phonePrefix.length)
  if (!validKey(secret) || !networkOn(env) || !otpOn(env) || !trustedSender(env) ||
      !env.WA_ACCESS_TOKEN?.trim() || env.TASKS_ORIGIN !== phoneOrigin || url.origin !== phoneOrigin ||
      !url.pathname.startsWith(phonePrefix) || url.search || !phoneOperation.test(action) ||
      req.method !== 'POST' || req.headers.get('content-type') !== 'application/json' || !raw || raw.byteLength > 4096)
    return hidden()
  const at = req.headers.get('x-tw-time') ?? ''
  const nonce = req.headers.get('x-tw-nonce') ?? ''
  const mac = req.headers.get('x-tw-auth') ?? ''
  if (!/^\d{13}$/.test(at) || Math.abs(Date.now() - Number(at)) > 30000 || !/^[a-f0-9]{32}$/.test(nonce))
    return hidden()
  const text = new TextDecoder().decode(raw)
  if (!await authentic(secret, payload(action, at, nonce, text), mac)) return hidden()
  if (action === 'ready') {
    if (!senderConfigured(env)) return hidden()
    ctx?.waitUntil(reportSenderHealth(env))
    return Response.json({ ready: true }, { headers: { 'cache-control': 'no-store' } })
  }
  const accepted = await accounts.exchange(env, { reservePhoneNonce: nonce, until: Number(at) + 31000 })
  if (!accepted.ok) return hidden()
  let data: unknown
  try { data = JSON.parse(text) } catch { return hidden() }
  switch (action) {
    case 'start':
    case 'claim':
    case 'code/status':
    case 'code/send':
    case 'code/verify':
      return phoneRoute(action, data, env)
    default: return hidden()
  }
}
