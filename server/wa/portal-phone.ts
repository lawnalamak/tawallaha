import * as accounts from './accounts.js'
import { networkOn } from './network.js'
import { otpOn, trustedSender } from './partner-otp.js'
import { phoneRoute } from './partner-phone.js'
import { authentic, payload, phoneOperation, phoneOrigin, phonePrefix, validKey } from '../../shared/phone-transport.js'
import type { Environment } from './worker.js'

const hidden = () => new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })

export async function portalPhone(req: Request, env: Environment, raw: ArrayBuffer | null) {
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
  if (action === 'ready') return Response.json({ ready: true }, { headers: { 'cache-control': 'no-store' } })
  const accepted = await accounts.exchange(env, { reservePhoneNonce: nonce, until: Number(at) + 31000 })
  if (!accepted.ok) return hidden()
  let data: unknown
  try { data = JSON.parse(text) } catch { return hidden() }
  switch (action) {
    case 'start':
    case 'claim':
    case 'code/send':
    case 'code/verify':
      return phoneRoute(action, data, env)
    default: return hidden()
  }
}
