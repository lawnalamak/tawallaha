import { chatOf } from './accounts.js'
import { listCodes } from './code-log.js'
import { authentic, phoneOrigin, signature, validKey } from '../../shared/phone-transport.js'
import { look, type Storage } from './admin-events.js'
import { directoryId, networkOn } from './network.js'
import { trustedSender, otpOn } from './partner-otp.js'
import { senderHealth } from './sender-health.js'
import type { Environment, Flags, Thread } from './worker.js'

const path = 'https://chat.internal/admin-activity'
const day = 86400000
const limit = 32
const hidden = () => new Response(null, { status: 404 })
export const indexId = (env: Environment) =>
  env.CHATS.idFromName('activity/v1/' + env.WABA_ID + '/' + env.PHONE_ID)
type Pointer = { room: string; until: number }

// Only room keys from already validated webhooks in the current account. Never scan other namespaces.
export async function seen(env: Environment, number: string) {
  if (!validKey(env.PARTNER_PHONE_SECRET) || !trustedSender(env)) return
  const room = String(env.CHATS.idFromName(env.WABA_ID + '/' + env.PHONE_ID + '/' + number))
  await env.CHATS.get(indexId(env)).fetch(new Request(path, { method: 'POST', body: room }))
}
const current = async (db: Storage) => ((await db.get<Pointer[]>('recent')) ?? []).filter(r => r.until > Date.now())
async function save(db: Storage, list: Pointer[]) {
  if (!list.length) return db.deleteAll()
  await db.put('recent', list)
  await db.setAlarm(Math.min(...list.map(p => p.until)))
}
export async function expire(db: Storage) {
  await save(db, await current(db))
}
export async function index(db: Storage, req: Request) {
  if (req.method === 'GET') return Response.json(await current(db))
  if (req.method !== 'POST') return hidden()
  const room = await req.text()
  if (!/^[a-f0-9]{64}$/.test(room)) return hidden()
  const list = (await current(db)).filter(item => item.room !== room)
  await save(db, [{ room, until: Date.now() + day }, ...list].slice(0, limit))
  return new Response(null, { status: 204 })
}

const alias = (s: string) => s.slice(0, 20).replace(/[0-9]/g, d => 'ghijklmnop'[Number(d)]!)
const userFor = async (env: Environment, room: string) => 'wa_' + alias(await signature(env.PARTNER_PHONE_SECRET!, 'admin-user-v1/' + room))

export async function project(env: Environment, room: string, thread?: Thread, flags?: Flags) {
  const now = Date.now()
  const otp = (flags?.codeUntil ?? 0) > now ? flags?.otp?.status : undefined
  // Older deployments did not keep a receipt history. The welcome flag was only set
  // after successful code verification. Never turn that signal into a Meta receipt.
  const stamp = (flags?.welcomeUntil ?? 0) - 7 * day
  const previousVerification = stamp > now - day && stamp <= now ? stamp : undefined
  if (!thread || thread.expires <= now || !thread.lastInbound ||
      !(thread.lastInbound * 1000 >= Date.parse(env.PUBLIC_FROM ?? ''))) return Response.json({ otp, previousVerification })
  const view = look(thread, now)
  const userId = await userFor(env, room)
  const phone = thread.contact?.phone ?? thread.recipient ?? thread.pending[0]?.from
  const suffix = phone && /^[1-9]\d{6,14}$/.test(phone) ? '•••• ' + phone.slice(-4) : undefined
  const city = thread.needs?.slice().reverse().find(t => t.status !== 'cancelled' && t.constraints?.city)?.constraints.city
  const requestCity = city && /^[\p{L}\p{M} .'-]{2,40}$/u.test(city) ? city.trim() : undefined
  const slot = view.slot
  const entries = (thread.deliveries ?? []).filter(e => e.at >= now - day)
  return Response.json({
    otp, previousVerification, incoming: thread.seen.filter(e => e.at >= now - day).length,
    queued: thread.pending.length, sent: entries.length,
    delivered: entries.filter(e => e.status === 'read' || e.status === 'delivered').length,
    failed: entries.filter(e => e.status === 'failed').length,
    user: view.partner ? undefined : { id: userId, phone: suffix, requestCity, status: 'active', requests: slot ? 1 : 0, language: view.language, lastActiveAt: view.lastActiveAt },
    request: !slot || view.partner ? undefined : {
      id: 'wr_' + alias(await signature(env.PARTNER_PHONE_SECRET!, 'admin-request-v1/' + room + '/' + slot.createdAt)),
      status: slot.status, city: requestCity, language: slot.language, createdAt: slot.createdAt,
      userId, offersCount: slot.offersCount,
    },
  })
}

export async function read(req: Request, env: Environment) {
  const key = env.PARTNER_PHONE_SECRET
  const at = req.headers.get('x-tw-time') || ''
  const nonce = req.headers.get('x-tw-nonce') || ''
  const contact = req.headers.get('x-tw-contact')
  if (contact !== null && !/^wa_[a-p]{20}$/.test(contact)) return hidden()
  const lookup = req.headers.get('x-tw-proof')
  if (lookup !== null && (lookup !== 'last' || contact !== null || !req.body)) return hidden()
  const number = lookup ? await readNumber(req) : ''
  if (lookup && !/^[1-9]\d{7,14}$/.test(number)) return hidden()
  const purpose = lookup ? 'tawallaha-admin-proof-v1/' + number :
    contact ? 'tawallaha-admin-contact-v1/' + contact : 'tawallaha-admin-activity-v1'
  if (req.method !== 'POST' || req.url !== phoneOrigin + '/bridge/admin/activity' ||
      !validKey(key) || !trustedSender(env) || env.TASKS_ORIGIN !== phoneOrigin ||
      !/^\d{13}$/.test(at) || Math.abs(Date.now() - Number(at)) > 30000 ||
      !/^[a-f0-9-]{36}$/.test(nonce) ||
      !await authentic(key, [purpose, at, nonce].join('\n'), req.headers.get('x-tw-auth') || ''))
    return hidden()
  const get = async (id: unknown) => {
    const r = await env.CHATS.get(id).fetch(new Request(path))
    if (!r.ok) throw Error('unavailable')
    return r.json()
  }
  if (lookup) {
    const id = env.CHATS.idFromString(chatOf(env, number))
    return env.CHATS.get(id).fetch(new Request('https://chat.internal/admin-proof'))
  }
  if (contact) {
    const current = await get(indexId(env)) as Pointer[]
    const ids = await Promise.all(current.map(p => userFor(env, p.room)))
    const pointer = current[ids.indexOf(contact)]
    if (!pointer) return hidden()
    return env.CHATS.get(env.CHATS.idFromString(pointer.room)).fetch(new Request('https://chat.internal/admin-contact'))
  }
  const [pointers, sender, network, codes] = await Promise.all([
    
    get(indexId(env)) as Promise<Pointer[]>, senderHealth(env),
    networkOn(env) ? get(directoryId(env)).catch(() => null) : null,
    listCodes(env).catch(() => null),
  ])
  const rows: unknown[] = []
  let missed = 0
  for (let i = 0; i < pointers.length; i += 5) {
    const results = await Promise.allSettled(pointers.slice(i, i + 5).map(p => get(env.CHATS.idFromString(p.room))))
    for (const r of results) {
      if (r.status === 'fulfilled') rows.push(r.value)
      else missed++
    }
  }
  return Response.json({
    rows, missed, codes, asOf: Date.now(), sender, network, otp: otpOn(env), search: env.ENABLE_SEARCH === 'on',
    media: env.ENABLE_MEDIA === 'on', ai: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
    assistant: env.REPLY_MODE === 'assistant' && env.PILOT === 'on',
  }, { headers: { 'cache-control': 'no-store' } })
}


// Only the private portal can sign a request for an individual registration.
async function readNumber(req: Request) {
  const reader = req.body!.getReader()
  let value = ''
  for (;;) {
    const part = await reader.read()
    if (part.done) return value
    if (part.value.byteLength + value.length > 15) { await reader.cancel(); return '' }
    value += new TextDecoder().decode(part.value)
  }
}
export function proof(flags?: Flags) {
  const now = Date.now()
  const stamp = (flags?.welcomeUntil ?? 0) - 7 * day
  return Response.json({ lastVerifiedAt: stamp <= now && stamp > now - 7 * day ? stamp : undefined },
    { headers: { 'cache-control': 'no-store' } })
}
