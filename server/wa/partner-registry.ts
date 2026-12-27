// The WhatsApp side of shared/contracts/partner/registry.ts, the original partner registry.
// It is one object of its own per business number, reached only from inside the worker. It holds
// partners who registered by proving an email, and which WhatsApp accounts carry an email that was
// only typed. Emails and keys are looked up by digest; no phone number is kept here.
import {
  registryFind,
  registryRegister,
  type RegistryPartner,
  type RegistryRefusal,
} from '../../shared/contracts/partner/registry.js'
import { details, retention } from './accounts.js'
import { token } from './network.js'
import type { Environment } from './worker.js'

export const registryId = (env: Environment) =>
  env.CHATS.idFromName('registry/' + env.WABA_ID + '/' + env.PHONE_ID)

// ---- Inside the registry object ----

type Listing = {
  /** WhatsApp rooms whose saved account carries this email, each until that account expires. */
  chats: Record<string, number>
  partner?: RegistryPartner & { expires: number }
}
type Used = { email: string; expires: number }
type Store = {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  delete?(key: string): Promise<boolean>
  list?<T>(): Promise<Map<string, T>>
  getAlarm(): Promise<number | null>
  setAlarm(time: number): Promise<void>
}
export type Op =
  | { op: 'list'; hash: string; chat: string; expires: number }
  | { op: 'unlist'; hash: string; chat: string }
  | { op: 'find'; hash: string }
  | { op: 'register'; hash: string; key: string; open: boolean; partner: Omit<RegistryPartner, 'id'> }
type Registered = { partner: RegistryPartner } | { refusal: RegistryRefusal | 'closed' }

function live(row: Listing | undefined, now: number): Listing {
  const chats = Object.fromEntries(Object.entries(row?.chats ?? {}).filter(([, until]) => until > now))
  return { chats, partner: row?.partner && row.partner.expires > now ? row.partner : undefined }
}
const nextExpiry = ({ chats, partner }: Listing) =>
  Math.min(...Object.values(chats), ...(partner ? [partner.expires] : []))

async function keep(db: Store, key: string, row: Listing) {
  if (!row.partner && !Object.keys(row.chats).length) return void (await db.delete!(key))
  await db.put(key, row)
  const due = nextExpiry(row)
  const alarm = await db.getAlarm()
  if (alarm === null || alarm > due) await db.setAlarm(due)
}

const publicly = ({ id, email, type, name, city, service }: RegistryPartner): RegistryPartner => ({
  id,
  email,
  type,
  name,
  city,
  service,
})

/**
 * Every decision is made between storage calls only, so no other request can come between reading
 * the record and writing it.
 */
export async function registryStore(db: Store, op: Op, now = Date.now()) {
  const at = 'email/' + op.hash
  const row = live(await db.get<Listing>(at), now)
  if (op.op === 'list') {
    row.chats[op.chat] = op.expires
    await keep(db, at, row)
    return null
  }
  if (op.op === 'unlist') {
    delete row.chats[op.chat]
    await keep(db, at, row)
    return null
  }
  /** A partner found again is kept for the same span as a saved WhatsApp account. */
  const renew = async () => {
    row.partner!.expires = now + retention
    await keep(db, at, row)
    return publicly(row.partner!)
  }
  if (op.op === 'find')
    return {
      partner: row.partner ? await renew() : null,
      listed: Object.keys(row.chats).length > 0,
    }

  const keyed = 'key/' + op.key
  const used = await db.get<Used>(keyed)
  if (used && used.expires > now && used.email !== op.hash) return { refusal: 'invalid' }
  if (row.partner)
    return used && used.expires > now ? { partner: await renew() } : { refusal: 'already_registered' }
  if (Object.keys(row.chats).length) return { refusal: 'possible_duplicate' }
  if (!op.open) return { refusal: 'closed' }
  const partner = { id: 'p_' + token(), ...op.partner }
  await db.put<Used>(keyed, { email: op.hash, expires: now + retention })
  row.partner = { ...partner, expires: now + retention }
  await keep(db, at, row)
  return { partner }
}

/** The registry object's alarm: drop what has expired. */
export async function registrySweep(db: Store, now = Date.now()) {
  let due = Infinity
  for (const [key, value] of await db.list!<Listing & Used>()) {
    if (key.startsWith('key/')) {
      if (value.expires <= now) await db.delete!(key)
      else due = Math.min(due, value.expires)
      continue
    }
    const row = live(value, now)
    if (!row.partner && !Object.keys(row.chats).length) await db.delete!(key)
    else {
      await db.put(key, row)
      due = Math.min(due, nextExpiry(row))
    }
  }
  if (due < Infinity) await db.setAlarm(due)
}

// ---- Callers inside the worker ----

async function digest(scope: 'email' | 'key', value: string) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('tawallaha/partner-' + scope + '/v1\n' + value),
  )
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const emailDigest = (email: string) => digest('email', email.trim().toLowerCase())

async function ask<T>(env: Environment, op: Op) {
  const r = await env.CHATS.get(registryId(env)).fetch(
    new Request('https://chat.internal/registry', { method: 'POST', body: JSON.stringify(op) }),
  )
  if (!r.ok) throw Error('registry did not answer')
  return (await r.json()) as T
}

/** Records that a saved WhatsApp account carries this email. False when it must be tried again. */
export async function listEmail(env: Environment, email: string, chat: string, expires: number) {
  try {
    await ask(env, { op: 'list', hash: await emailDigest(email), chat, expires })
    return true
  } catch {
    return false
  }
}
/** A listing left behind only refuses a registration until it expires, so failure is not raised. */
export async function unlistEmail(env: Environment, email: string, chat: string) {
  try {
    await ask(env, { op: 'unlist', hash: await emailDigest(email), chat })
  } catch {}
}

// ---- The two routes of the private entrypoint ----

const STATUS: Record<RegistryRefusal, number> = {
  already_registered: 409,
  possible_duplicate: 409,
  invalid: 422,
  rate_limited: 429,
}
const json = (status: number, value: unknown) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
const refuse = (error: RegistryRefusal) => json(STATUS[error], { error })

export async function registryRoute(route: 'find' | 'register', body: unknown, env: Environment) {
  if (route === 'find') {
    const parsed = registryFind.safeParse(body)
    if (!parsed.success) return refuse('invalid')
    return json(200, await ask(env, { op: 'find', hash: await emailDigest(parsed.data.email) }))
  }
  const parsed = registryRegister.safeParse(body)
  if (!parsed.success) return refuse('invalid')
  const { key, type, name, city, service } = parsed.data
  const email = parsed.data.email.toLowerCase()
  // The same rules a partner's name, city and service meet on the WhatsApp form.
  const checked = details(new URLSearchParams({ name, city, service }))
  if (!checked) return refuse('invalid')
  const result = await ask<Registered>(env, {
    op: 'register',
    hash: await emailDigest(email),
    key: await digest('key', key),
    // Off until the owner sets it: see docs/whatsapp-partner-requests.md.
    open: env.PARTNER_REGISTRATION === 'on',
    partner: { email, type, ...checked },
  })
  if ('partner' in result) return json(200, result)
  // Not a refusal of this person: the portal reports the registry as unreachable.
  if (result.refusal === 'closed') return new Response(null, { status: 503 })
  return refuse(result.refusal)
}
