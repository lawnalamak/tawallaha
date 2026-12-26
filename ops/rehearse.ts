// Offline only. Never import this module from the public worker.
// The caller must obtain both namespace identities for the same logical room.
import type { Tasks } from '../server/wa/tasks.js'
import { prune, wake } from '../server/wa/tasks.js'
import type { Account, Entry } from '../server/wa/accounts.js'
import type { Candidate } from '../server/wa/network.js'
import type { Outbox, Entry as Delivery } from '../server/wa/delivery.js'
import type { Incoming } from '../server/wa/transport.js'

type Conversation = Tasks & {
  expires: number
  seen: { id: string; at: number }[]
  pending: Incoming[]
  outgoing?: Outbox
  deliveries?: Delivery[]
}
export type Snapshot = {
  rooms: { id: string; thread?: Conversation; account?: Account }[]
  partners: Candidate[]
  access: {
    entries: Record<string, Entry>
    limits: Record<string, { until: number; count: number }>
  }
}
const valid = /^[a-f0-9]{64}$/
export function rehearse(input: Snapshot, mapping: ReadonlyMap<string, string>, now: number) {
  const snapshot = structuredClone(input)
  const ids = new Set(snapshot.rooms.map((r) => r.id))
  if (
    ids.size !== snapshot.rooms.length ||
    ids.size !== mapping.size ||
    new Set(mapping.values()).size !== ids.size
  )
    throw Error('Ambiguous mapping')
  function remap(id: string) {
    const next = mapping.get(id)
    if (!next || !ids.has(id) || !valid.test(id) || !valid.test(next) || ids.has(next))
      throw Error('Unresolved room')
    return next
  }
  // Inactive plans only. No alarms, writes or outgoing messages during rehearsal.
  const alarms = new Map<string, number>()
  for (const r of snapshot.rooms) {
    r.id = remap(r.id)
    if (r.account && r.account.expires <= now) delete r.account
    const t = r.thread
    if (
      t?.outgoing?.phase === 'sending' ||
      t?.collection?.call?.status === 'pending' ||
      t?.collection?.invites?.some((i) => i.state === 'pending')
    )
      throw Error('In-flight operation')
    if (!t || t.expires <= now) {
      if (t?.pending.length || t?.outgoing) throw Error('Expired queue')
      delete r.thread
      if (r.account) alarms.set(r.id, r.account.expires)
      continue
    }
    prune(t, now)
    if (t.guest) t.guest.owner = remap(t.guest.owner)
    for (const i of t.profile?.invitations ?? []) if (i.owner) i.owner = remap(i.owner)
    for (const d of t.deliveries ?? []) if (d.invite) d.invite.owner = remap(d.invite.owner)
    for (const batch of [t.proposal, t.collection])
      for (const match of batch?.matches?.list ?? []) match.id = remap(match.id)
    for (const i of t.collection?.invites ?? []) i.provider = remap(i.provider)
    for (const o of t.collection?.offers ?? []) if (o.guestId) o.guestId = remap(o.guestId)
    const appointment = t.collection?.appointment
    if (
      appointment &&
      (!t.collection?.invites?.some((i) => i.id === appointment.ticket) ||
        !t.collection.offers.some((o) => o.nonce === appointment.ticket))
    )
      throw Error('Broken appointment')
    const next = t.outgoing?.next ?? (t.pending.length ? now : wake(t, t.expires))
    if (!Number.isFinite(next) || (next >= t.expires && t.outgoing)) throw Error('Invalid alarm')
    alarms.set(r.id, Math.max(next, now))
  }
  snapshot.partners = snapshot.partners.filter((p) => p.expires > now)
  const rooms = new Map(snapshot.rooms.map((r) => [r.id, r]))
  for (const p of snapshot.partners) {
    p.id = remap(p.id)
    if (rooms.get(p.id)?.thread?.profile?.active?.key !== p.key) throw Error('Inactive partner')
  }
  for (const [k, e] of Object.entries(snapshot.access.entries)) {
    if (e.expires <= now) delete snapshot.access.entries[k]
    else e.chat = remap(e.chat)
  }
  for (const [k, e] of Object.entries(snapshot.access.limits))
    if (e.until <= now) delete snapshot.access.limits[k]
  const earliest = (times: number[]) => (times.length ? Math.min(...times) : null)
  return {
    snapshot,
    aliases: new Map(mapping),
    alarms,
    directoryAlarm: earliest(snapshot.partners.map((p) => p.expires)),
    accessAlarm: earliest([
      ...Object.values(snapshot.access.entries).map((e) => e.expires),
      ...Object.values(snapshot.access.limits).map((e) => e.until),
    ]),
  }
}

// Translate only known, unexpired private links. Never rewrite a host, free text, or query string.
// The destination handler must still validate the ticket, availability and request origin.
export function linkPath(plan: ReturnType<typeof rehearse>, oldPath: string, now: number) {
  const parts = /^\/(q|partner|bid|calendar)\/([a-f0-9]{64})\/([a-f0-9]{32})$/.exec(oldPath)
  if (!parts) return
  const [, kind, source, ticket] = parts
  const next = plan.aliases.get(source)
  const thread = plan.snapshot.rooms.find((r) => r.id === next)?.thread
  if (!thread || thread.expires <= now) return
  const c = thread.collection
  const validTicket =
    kind === 'partner'
      ? thread.profile && thread.profile.until > now && thread.profile.session === ticket
      : kind === 'calendar'
        ? thread.calendars?.some((x) => x.expires > now && x.token === ticket)
        : c &&
          c.expires > now &&
          (!c.appointment || c.appointment.stage === 'review') &&
          (kind === 'q' ? c.token === ticket : c.invites?.some((x) => x.id === ticket))
  if (validTicket) return '/' + kind + '/' + next + '/' + ticket
}
