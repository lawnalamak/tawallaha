// The producer of the admin console's summary index: docs/portals/admin/EVENTS.md and
// shared/contracts/admin/events.ts on feature/admin-console. Off unless the Worker has both the private
// ADMIN_EVENTS binding and ADMIN_ID_KEY; while off nothing is wrapped and nothing is kept.
//
// A chat notes what changed beside its own record (`admin`), then its alarm hands that to one relay
// object, which alone talks to the console. A console that is down or slow therefore never holds a reply.
// Only statuses, times, counts and a language code leave the chat: no text, number, name or token.
import { token } from './network.js'
import type { Collection, Tasks } from './tasks.js'

type Status =
  | 'awaiting_approval'
  | 'contacting'
  | 'awaiting_partner'
  | 'offers_received'
  | 'coordinated'
  | 'in_progress'
  | 'completed'
  | 'stuck'
  | 'cancelled'
type Resource = 'requests' | 'users'
type Summary = {
  status: Status
  createdAt: number
  updatedAt: number
  completedAt?: number
  language?: string
  offersCount: number
  attentionSince?: number
}
type Person = { language?: string; lastActiveAt: number }
type Change =
  | { resource: 'requests'; ref: string; version: number; record: Summary }
  | { resource: 'users'; version: number; record: Person }
type Tracked = { ref: string; token?: string; expires: number; record: Summary }
export type State = {
  version: number
  request?: Tracked
  /** The person's summary as last noted, so that it is noted again only when it changes. */
  user?: string
  gone?: boolean
  outbox: Record<string, Change>
}
/** The upsert of the contract, with its ids. */
type Outgoing = { type: 'upsert'; resource: Resource; version: number; record: { id: string } }

type Thread = Tasks & { language?: string; pending?: unknown[] }
export interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  setAlarm(time: number): Promise<void>
  getAlarm(): Promise<number | null>
  delete?(key: string): Promise<boolean>
  list?<T>(): Promise<Map<string, T>>
  deleteAll(): Promise<void>
}
export interface AdminEnvironment {
  CHATS: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(request: Request): Promise<Response> }
  }
  WABA_ID: string
  PHONE_ID: string
  ADMIN_EVENTS?: { fetch(url: string, init?: RequestInit): Promise<Response> }
  ADMIN_ID_KEY?: string
}

const KEY = 'admin'
const THREAD = 'thread'
const soon = 100
const later = 30000
const giveUp = 5000
/** The relay is our own object; a chat still does not wait long for it. */
const relayWait = 1000

export const on = (env: AdminEnvironment) => !!env.ADMIN_EVENTS && (env.ADMIN_ID_KEY?.length ?? 0) >= 32
export const relayId = (env: AdminEnvironment) =>
  env.CHATS.idFromName(`admin-events/${env.WABA_ID}/${env.PHONE_ID}`)

/** Drops unset fields, which the console refuses. */
const set = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
const code = (language?: string) =>
  language && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language) ? language : undefined

function statusOf(c: Collection): Status {
  // As the READ_BINDING.md mapping on feature/admin-console.
  switch (c.appointment?.stage) {
    case 'review':
      return 'awaiting_approval'
    case 'waiting':
      return 'awaiting_partner'
    case 'confirmed':
      return 'coordinated'
    case 'working':
    case 'reported':
      return 'in_progress'
    case 'complete':
      return 'completed'
    case 'disputed':
      return 'stuck'
  }
  if (c.offers.some((o) => !o.withdrawn)) return 'offers_received'
  const invites = c.invites ?? []
  if (!invites.length) return 'awaiting_partner'
  if (invites.every((i) => i.delivery === 'failed')) return 'stuck'
  const reached = invites.some((i) => i.delivery !== 'failed' && (i.delivery || i.state === 'accepted'))
  return reached ? 'awaiting_partner' : 'contacting'
}

/** What a chat record says now. */
export function look(thread: Thread | undefined, now: number) {
  const c = thread?.collection && thread.collection.expires > now ? thread.collection : undefined
  const p = thread?.proposal && thread.proposal.until > now ? thread.proposal : undefined
  return {
    gone: !thread,
    idle: !thread?.pending?.length,
    partner: !!(thread?.profile || thread?.guest),
    language: code(thread?.language),
    lastActiveAt: thread?.lastInbound ? Math.min(now, thread.lastInbound * 1000) : undefined,
    slot: c
      ? {
          token: c.token as string | undefined,
          expires: c.expires,
          status: statusOf(c),
          language: code(c.language),
          offersCount: c.offers.filter((o) => !o.withdrawn).length,
          createdAt: c.expires - 6 * 3600000,
        }
      : p
        ? {
            token: undefined,
            expires: p.until,
            status: 'awaiting_approval' as Status,
            language: code(p.language),
            offersCount: 0,
            createdAt: p.until - 15 * 60000,
          }
        : undefined,
  }
}

function merge(
  held: State | undefined,
  view: ReturnType<typeof look>,
  now: number,
  partner: boolean,
): State {
  const state: State = held ? structuredClone(held) : { version: 0, outbox: {} }
  const next = () => (state.version = Math.max(now, state.version + 1))
  const note = (ref: string, record: Summary) => {
    state.outbox['requests/' + ref] = { resource: 'requests', ref, version: next(), record }
  }
  const was = state.request
  const slot = view.slot
  // A preview becomes the same request when approved; a lapsed preview does not.
  const same =
    was && slot && (was.token === undefined ? was.expires > now : was.token === slot.token) && was
  if (was && !same) {
    const { status, attentionSince: _, ...rest } = was.record
    // Tracking ends after six hours; a booked visit is not thereby cancelled.
    const lapsed = now >= was.expires && ['coordinated', 'in_progress', 'stuck'].includes(status)
    if (status !== 'completed' && !lapsed)
      note(was.ref, { ...rest, status: 'cancelled', updatedAt: now })
    delete state.request
  }
  if (slot) {
    const before = same ? same.record : undefined
    const record = set<Summary>({
      status: slot.status,
      createdAt: before?.createdAt ?? Math.min(now, slot.createdAt),
      updatedAt: before?.updatedAt ?? now,
      completedAt: slot.status === 'completed' ? (before?.completedAt ?? now) : undefined,
      language: slot.language,
      offersCount: slot.offersCount,
      attentionSince: slot.status === 'stuck' ? (before?.attentionSince ?? now) : undefined,
    })
    const ref = same ? same.ref : token()
    if (!before || JSON.stringify(record) !== JSON.stringify(before)) {
      record.updatedAt = now
      note(ref, record)
    }
    state.request = set<Tracked>({ ref, token: slot.token, expires: slot.expires, record })
  }
  if (view.gone) {
    state.gone = true
    delete state.user
    return state
  }
  delete state.gone
  // A person is noted once their message is handled, when a partner's chat can be told apart.
  if (view.idle && view.lastActiveAt && (state.request || !(view.partner || partner))) {
    const record = set<Person>({ language: view.language, lastActiveAt: view.lastActiveAt })
    const signature = JSON.stringify(record)
    if (signature !== state.user) {
      state.user = signature
      state.outbox.users = { resource: 'users', version: next(), record }
    }
  }
  return state
}

export const advance = (
  held: State | undefined,
  thread: Thread | undefined,
  now: number,
  partner = false,
) => merge(held, look(thread, now), now, partner)

async function ensureAlarm(db: Storage, at: number) {
  const alarm = await db.getAlarm()
  if (alarm === null || alarm > at) await db.setAlarm(at)
}
const empty = (state: State) => !Object.keys(state.outbox).length

const safely = async (work: () => Promise<void>) => {
  try {
    await work()
  } catch {
    console.warn('admin summary not noted')
  }
}

/**
 * Reads what was noted before and works out what to note now. The returned write issues its storage
 * call at once, so that issued beside the chat's own write the two are committed together.
 */
async function prepare(db: Storage, view: () => ReturnType<typeof look>) {
  let write: (() => Promise<void>) | undefined
  // Inside `safely`: a record this code cannot read must not fail the chat's write.
  await safely(async () => {
    const held = await db.get<State>(KEY)
    const partner = !!(await db.get('partner-account'))
    const now = Date.now()
    const state = merge(held, view(), now, partner)
    if (state.gone && empty(state)) {
      if (held) write = async () => void (await db.delete!(KEY))
      return
    }
    const changed = JSON.stringify(state) !== JSON.stringify(held)
    write = async () => {
      if (changed) await db.put(KEY, state)
      if (!empty(state)) await ensureAlarm(db, now + (state.version === held?.version ? later : soon))
    }
  })
  return write
}

/** Both writes are issued before either is awaited. */
async function together<T>(chat: () => Promise<T>, write?: () => Promise<void>) {
  const done = chat()
  const noted = write && safely(write)
  const result = await done
  await noted
  return result
}

/** The chat's storage, noting every change of the chat record in the write that makes it. */
export function observed(db: Storage): Storage {
  const gone = () => prepare(db, () => look(undefined, Date.now()))
  return {
    get: <T>(key: string) => db.get<T>(key),
    async put<T>(key: string, value: T) {
      if (key !== THREAD) return db.put(key, value)
      const write = await prepare(db, () => look(value as Thread, Date.now()))
      return together(() => db.put(key, value), write)
    },
    setAlarm: (time) => db.setAlarm(time),
    getAlarm: () => db.getAlarm(),
    async delete(key) {
      if (key !== THREAD) return db.delete!(key)
      const write = await gone()
      return together(() => db.delete!(key), write)
    },
    list: <T>() => db.list!<T>(),
    async deleteAll() {
      let others: string[] | undefined
      await safely(async () => {
        if (await db.get<State>(KEY)) others = [...(await db.list!()).keys()].filter((k) => k !== KEY)
      })
      // Nothing was ever noted for this chat.
      if (!others) return db.deleteAll()
      // `deleteAll` cannot be joined to another write, so the records are deleted by name.
      const write = await gone()
      const keys = others
      await together(() => Promise.all(keys.map((key) => db.delete!(key))), write)
    },
  }
}

let cached: { secret: string; key: Promise<CryptoKey> } | undefined
/** `rq_` or `us_` and 24 letters, as EVENTS.md derives them: stable, and not reversible without the key. */
async function adminId(env: AdminEnvironment, prefix: 'rq_' | 'us_', identity: string) {
  const secret = env.ADMIN_ID_KEY!
  if (cached?.secret !== secret)
    cached = {
      secret,
      key: crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      ),
    }
  const mac = await crypto.subtle.sign(
    'HMAC',
    await cached.key,
    new TextEncoder().encode(prefix + identity),
  )
  return (
    prefix +
    Array.from(
      new Uint8Array(mac, 0, 12),
      (b) => 'abcdefghijklmnop'[b >> 4] + 'abcdefghijklmnop'[b & 15],
    ).join('')
  )
}

/** Run at the end of a chat's alarm: passes what it noted to the relay and forgets what was taken. */
export async function handoff(env: AdminEnvironment, db: Storage, chat: string) {
  await safely(async () => {
    const state = await db.get<State>(KEY)
    if (!state || empty(state)) return
    const sent = Object.entries(state.outbox)
    const userId = await adminId(env, 'us_', chat)
    const events: Outgoing[] = await Promise.all(
      sent.map(async ([, change]) => ({
        type: 'upsert' as const,
        resource: change.resource,
        version: change.version,
        record:
          change.resource === 'users'
            ? { id: userId, ...change.record }
            : { id: await adminId(env, 'rq_', change.ref), userId, ...change.record },
      })),
    )
    let taken = false
    try {
      const reply = await within(
        relayWait,
        env.CHATS.get(relayId(env)).fetch(
          new Request('https://chat.internal/admin-events', {
            method: 'POST',
            body: JSON.stringify(events),
          }),
        ),
      )
      taken = reply.ok
    } catch {}
    // Messages may have arrived meanwhile: only what is still as sent is forgotten.
    const latest = await db.get<State>(KEY)
    if (!latest) return
    if (taken)
      for (const [name, change] of sent)
        if (latest.outbox[name]?.version === change.version) delete latest.outbox[name]
    if (latest.gone && empty(latest)) return void (await db.delete!(KEY))
    await db.put(KEY, latest)
    if (!empty(latest)) await ensureAlarm(db, Date.now() + (taken ? soon : later))
  })
}

/** `work`, or a failure once `ms` have passed. */
async function within<T>(ms: number, work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('slow')), ms)))
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

const eventKey = (e: Outgoing) => 'event/' + e.resource + '/' + e.record.id
type Retry = { at: number; tries: number }

/** The relay keeps the newest summary of each record until the console has answered for it. */
export async function enqueue(db: Storage, events: Outgoing[]) {
  for (const event of events) {
    const held = await db.get<Outgoing>(eventKey(event))
    if (!held || held.version < event.version) await db.put(eventKey(event), event)
  }
  const retry = await db.get<Retry>('retry')
  await ensureAlarm(db, Math.max(Date.now(), retry?.at ?? 0))
}

export async function deliver(env: AdminEnvironment, db: Storage) {
  const waiting = [...(await db.list!<Outgoing>())].filter(([k]) => k.startsWith('event/'))
  // The contract takes at most 100 events in at most 64KB; a summary is far below 600 bytes.
  const batch = waiting.slice(0, 100)
  if (!batch.length) return
  let status = 0
  let results: string[] = []
  try {
    const reply = await within(
      giveUp,
      env.ADMIN_EVENTS!.fetch('https://admin-events/v1/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: batch.map(([, e]) => e) }),
      }),
    )
    if (reply.status === 200) results = ((await reply.json()) as { results: string[] }).results
    status = reply.status
  } catch {
    status = 0
  }
  if (status !== 200 && status !== 400) {
    const tries = ((await db.get<Retry>('retry'))?.tries ?? 0) + 1
    const at = Date.now() + Math.min(5000 * 2 ** (tries - 1), 5 * 60000)
    await db.put<Retry>('retry', { at, tries })
    await db.setAlarm(at)
    return
  }
  // A refusal is a fault of this producer: sending it again would not change the answer.
  const refused =
    status === 400 ? batch.length : results.filter((r) => r === 'rejected' || r === 'conflict').length
  if (refused) console.warn('admin events refused', refused)
  for (const [name, event] of batch)
    if ((await db.get<Outgoing>(name))?.version === event.version) await db.delete!(name)
  await db.delete!('retry')
  if (waiting.length > batch.length) await ensureAlarm(db, Date.now() + soon)
}
