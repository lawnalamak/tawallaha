import { signature, validKey } from '../../shared/phone-transport.js'
import { advances, type Delivery, type Receipt } from './delivery.js'
import { trustedSender } from './partner-otp.js'
import type { Environment } from './worker.js'
import type { Storage } from './admin-events.js'

// Separate from both the challenge and the chat. The only durable identifiers here
// are domain-specific MACs. No browser state, message IDs, code or number is stored.
const day = 86400000
const path = 'https://chat.internal/code-log'
export const logId = (env: Environment) => env.CHATS.idFromName('code-log/v1/' + env.WABA_ID + '/' + env.PHONE_ID)
type State = Delivery | 'unconfirmed'
type Attempt = {
  at: number; suffix: string; match: string; status: State; message?: string
  deliveredAt?: number; failedAt?: number; verifiedAt?: number
}
type Update = { attempt: string; row: Attempt } | { attempt: string; verifiedAt: number }
  | { message: string; receipt: Receipt; at: number }
const enabled = (env: Environment) => validKey(env.PARTNER_PHONE_SECRET) && trustedSender(env) &&
  env.AUDIENCE === 'public' && env.REPLY_MODE === 'assistant'
const hash = (env: Environment, value: string) => signature(env.PARTNER_PHONE_SECRET!, 'admin-code-v1/' + value)
export const matchPhone = (env: Environment, phone: string) => hash(env, 'phone/' + phone)
async function note(env: Environment, body: Update) {
  const response = await env.CHATS.get(logId(env)).fetch(new Request(path, { method: 'POST', body: JSON.stringify(body) }))
  if (!response.ok) throw Error('report unavailable')
}
export async function sent(env: Environment, attempt: string, phone: string, status: State, message?: string) {
  if (!enabled(env)) return
  const at = Date.now()
  await note(env, { attempt, row: {
    at, suffix: phone.slice(-4), match: await matchPhone(env, phone), status,
    message: message ? await hash(env, 'message/' + message) : undefined,
    failedAt: status === 'failed' ? at : undefined,
    deliveredAt: status === 'delivered' || status === 'read' ? at : undefined,
  } })
}
export async function confirmed(env: Environment, attempt: string) {
  if (enabled(env)) await note(env, { attempt, verifiedAt: Date.now() })
}
export async function receipt(env: Environment, id: string, status: Receipt) {
  if (enabled(env)) await note(env, { message: await hash(env, 'message/' + id), receipt: status, at: Date.now() })
}
export async function listCodes(env: Environment) {
  const r = await env.CHATS.get(logId(env)).fetch(new Request(path))
  if (!r.ok) throw Error('report unavailable')
  return await r.json() as Omit<Attempt,'message'>[]
}
function advance(row: Attempt, status: Receipt, at: number) {
  if (row.status !== 'unconfirmed' && !advances(row.status, status)) return
  row.status = status
  if (status === 'delivered' || status === 'read') {
    row.deliveredAt ??= at
    delete row.failedAt
  } else if (status === 'failed') row.failedAt = at
}
type Early = {receipt: Receipt; at: number}
export async function handle(db: Storage, req?: Request) {
  const update = req?.method === 'POST' ? await req.json() as Update : undefined
  const now = Date.now()
  if (update && 'message' in update) {
    const key = await db.get<string>('m/' + update.message)
    const row = key && await db.get<Attempt>(key)
    if (key && row && row.at + day > now) {
      advance(row, update.receipt, update.at)
      await db.put(key, row)
    } else {
      // A receipt can arrive before Graph returns the id. Ignore unrelated receipts after a short grace period.
      const early = (await db.get<Record<string, Early>>('early')) ?? {}
      if (advances(early[update.message]?.receipt, update.receipt))
        early[update.message] = { receipt: update.receipt, at: update.at }
      await db.put('early', Object.fromEntries(Object.entries(early).filter(([,e]) => now - e.at < 60000).slice(-128)))
      await schedule(db, now + 60000)
    }
  } else if (update && 'row' in update) {
    const key = 'a/' + update.attempt
    const row = update.row
    if (row.message) {
      const early = (await db.get<Record<string, Early>>('early'))?.[row.message]
      if (early && now - early.at < 60000) advance(row, early.receipt, early.at)
      await db.put('m/' + row.message, key)
    }
    await db.put(key, row)
    await schedule(db, row.at + day)
  } else if (update) {
    const key = 'a/' + update.attempt
    const row = await db.get<Attempt>(key)
    if (row && row.at + day > now) await db.put(key, { ...row, verifiedAt: update.verifiedAt })
  } else {
    const rows = []
    let next = Infinity
    const all = await db.list!<Attempt>()
    for (const [key, row] of all) {
      if (!key.startsWith('a/')) continue
      const { message, ...safe } = row
      if (row.at + day > now) {
        rows.push(safe)
        next = Math.min(next, row.at + day)
      } else if (!req) {
        if (message) await db.delete!('m/' + message)
        await db.delete!(key)
      }
    }
    if (req) return Response.json(rows.sort((a,b) => b.at - a.at))
    const fresh = Object.entries(await db.get<Record<string, Early>>('early') ?? {}).filter(([,e]) => now - e.at < 60000)
    if (fresh.length) {
      await db.put('early', Object.fromEntries(fresh))
      next = Math.min(next, ...fresh.map(([,e]) => e.at + 60000))
    } else await db.delete!('early')
    if (Number.isFinite(next)) await db.setAlarm(next)
  }
  return new Response(null, { status: 204 })
}
async function schedule(db: Storage, at: number) {
  const alarm = await db.getAlarm()
  if (!alarm || alarm > at) await db.setAlarm(at)
}
