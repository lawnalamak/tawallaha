import { z } from 'zod'
import { changesOffer, PartnerError, partnerRequest } from '../../shared/contracts/partner'
import { applyCommand } from '../../src/portals/partner/domain/commands'
import { can } from '../../src/portals/partner/domain/machine'
import { expire } from '../../src/portals/partner/domain/expiry'
import type { BusinessRecord } from './store'
import type { ObjectStorage, StorageOps } from './durable-store'
import type { PartnerRef, RequestSource } from './source'
import { visibleTask, type DispatchRow, type DispatchStore } from './dispatch'

const tag = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[\p{L}\p{M} ]+$/u)
const batch = z.uuid()
const input = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('invite'),
    batch,
    city: tag,
    service: tag,
    need: z
      .string()
      .trim()
      .min(4)
      .max(400)
      .refine((s) => !/@|https?:|www\.|(?:\p{N}[\s().+-]*){7}/iu.test(s)),
  }),
  z.strictObject({ op: z.literal('read'), batches: z.array(batch).max(10) }),
  z.strictObject({ op: z.literal('remove'), batches: z.array(batch).max(10) }),
])
const normalized = (value: string) =>
  value
    .trim()
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/\s+/g, ' ')
const serviceKey = (s: string) =>
  normalized(s)
    .split(' ')
    .map((v) => v.replace(/^ال/u, ''))
    .join(' ')
const slot = (biz: string, id: string) => 'invitation:' + biz + ':' + id
type Batch = { until: number; slots: string[] }
type Ticket = DispatchRow & { company: string; verified: boolean; keys: string[]; until: number }
const week = 7 * 86400000

async function remove(db: StorageOps, key: string, group: Batch) {
  for (const slot of group.slots) await db.delete(slot)
  await db.delete(key)
}

export async function cleanInvites(db: ObjectStorage) {
  let next = Infinity
  for (const [key, group] of await db.list<Batch>({ prefix: 'batch:' })) {
    if (group.until <= Date.now()) await db.transaction((tx) => remove(tx, key, group))
    else next = Math.min(next, group.until)
  }
  return next
}

/** Private binding only. The batch capability never appears in a partner or app response. */
export async function exchange(db: ObjectStorage, raw: unknown) {
  const parsed = input.safeParse(raw)
  if (!parsed.success) return Response.json({ error: 'invalid' }, { status: 400 })
  const data = parsed.data
  const now = Date.now(),
    at = new Date(now).toISOString()
  const result = await db.transaction(async (tx) => {
    if (data.op === 'invite') {
      const key = 'batch:' + data.batch
      const existing = await tx.get<Batch>(key)
      if (existing) return { count: existing.slots.length, until: existing.until }
      const group: Batch = { until: now + week, slots: [] }
      const businesses = await tx.list<BusinessRecord>({ prefix: 'business:' })
      const eligible = [...businesses.values()].filter(
        ({ business: b, dataDeletionRequestedAt }) =>
          !dataDeletionRequestedAt &&
          b.receiving &&
          b.consentAt &&
          b.coverage.some((a) => !a.districts.length && normalized(a.city) === normalized(data.city)) &&
          b.fields.some((f) => serviceKey(f) === serviceKey(data.service)),
      )
      const start = Math.floor(Math.random() * eligible.length)
      for (let i = 0; i < Math.min(5, eligible.length); i++) {
        const { business: b } = eligible[(start + i) % eligible.length]
        const id = crypto.randomUUID(),
          ref = slot(b.id, id)
        const view = partnerRequest.parse({
          id,
          reference: 'APP-' + id.slice(0, 8),
          title: data.service,
          need: data.need,
          category: data.service,
          area: { city: data.city, district: '' },
          wantedAt: '',
          details: [],
          contact: null,
          exactLocation: null,
          attachments: [],
          branchId: null,
          state: 'new',
          receivedAt: at,
          updatedAt: at,
          respondBy: new Date(group.until).toISOString(),
          offers: [],
          offerRevision: 0,
          discountRequest: null,
          appointment: null,
          proofs: [],
          rating: null,
          events: [{ id: crypto.randomUUID(), at, by: 'customer', type: 'received', text: '' }],
        })
        await tx.put(ref, {
          view,
          company: b.name,
          verified: b.verification.state === 'verified',
          keys: [],
          until: group.until,
        } satisfies Ticket)
        group.slots.push(ref)
      }
      if (group.slots.length) await tx.put(key, group)
      return { count: group.slots.length, until: group.until }
    }
    const results = []
    for (const batch of data.batches) {
      const key = 'batch:' + batch
      const group = await tx.get<Batch>(key)
      if (!group) continue
      if (data.op === 'remove' || group.until <= now) {
        await remove(tx, key, group)
        continue
      }
      for (const ref of group.slots) {
        const ticket = await tx.get<Ticket>(ref)
        if (!ticket) continue
        const { view, company, verified } = ticket
        expire(view, now)
        const offer = view.offers.at(-1)
        if (!offer?.sentAt || !offer.validUntil) continue
        results.push({
          batch,
          id: view.id,
          revision: offer.revision,
          provider: { name: company, verified },
          price: offer.price,
          currency: offer.currency,
          priceKind: offer.kind,
          fees: offer.extras,
          warranty: offer.warranty,
          terms: [offer.terms, offer.note].filter(Boolean).join('\n'),
          start: offer.startsAt,
          minutes: offer.durationMinutes,
          validUntil: offer.validUntil,
          receivedAt: offer.sentAt,
          state: offer.state,
        })
      }
    }
    return { results }
  })
  return Response.json(result)
}

async function openTickets(db: StorageOps, businessId: string, now: number) {
  const rows = await db.list<Ticket>({ prefix: slot(businessId, '') })
  return [...rows.values()].filter((t) => t.until > now)
}

/** Reuse the invitation's lifetime, key and transaction; the customer's view never includes a roster. */
export function dispatchStore(db: StorageOps): DispatchStore {
  return {
    rows: openTickets.bind(null, db),
    async save(businessId, item, claimableBranch) {
      const ref = slot(businessId, item.requestId)
      const ticket = await db.get<Ticket>(ref)
      if (!ticket || ticket.view.id !== item.requestId) throw new PartnerError('not_found')
      const { revision, employeeId, progress, updatedAt } = item
      ticket.assignment = { revision, employeeId, progress, updatedAt, claimableBranch }
      ticket.view.branchId = item.branchId
      await db.put(ref, ticket)
    },
    offDuty: async (businessId) => (await db.get<string[]>('off-duty:' + businessId)) ?? [],
    async setOffDuty(businessId, ids) {
      if (ids.length) await db.put('off-duty:' + businessId, ids)
      else await db.delete('off-duty:' + businessId)
    },
  }
}

/** Membership can change between an API authorization and the source's own transaction. */
async function staff(db: StorageOps, { businessId, actor }: PartnerRef) {
  const business = await db.get<BusinessRecord>('business:' + businessId)
  const me = business?.employees.find((e) => e.id === actor?.id)
  if (
    !business ||
    business.dataDeletionRequestedAt ||
    !me ||
    me.state !== 'active' ||
    me.role !== actor?.role
  )
    throw new PartnerError('forbidden')
  return { business, me }
}

export function portalSource(db: ObjectStorage): RequestSource {
  return {
    async list(partner) {
      return db.transaction(async (tx) => {
        const who = await staff(tx, partner)
        const rows = await openTickets(tx, partner.businessId, Date.now())
        return rows.filter((t) => visibleTask(who, t)).map((t) => t.view)
      })
    },
    async get(partner, id) {
      return db.transaction(async (tx) => {
        const who = await staff(tx, partner)
        const t = await tx.get<Ticket>(slot(partner.businessId, id))
        return t && t.until > Date.now() && visibleTask(who, t) ? t.view : null
      })
    },
    async apply(partner, id, command, key, expectedRevision) {
      return db.transaction(async (tx) => {
        const who = await staff(tx, partner)
        const ref = slot(partner.businessId, id),
          ticket = await tx.get<Ticket>(ref),
          now = Date.now()
        if (!ticket || ticket.until <= now || !visibleTask(who, ticket))
          throw new PartnerError('not_found')
        const { view, keys } = ticket
        if (keys.includes(key)) return view
        const updatesOffer = changesOffer(command.type)
        const revision = view.offerRevision ?? 0
        if (updatesOffer && expectedRevision !== undefined && revision !== expectedRevision)
          throw new PartnerError('conflict', 'offer_changed')
        expire(view, now)
        if (!can(view, command.type) || keys.length >= 40) throw new PartnerError('conflict')
        if (command.type === 'view' && view.state !== 'new') return view
        if (
          'offer' in command &&
          (command.offer.attachments.length || Date.parse(command.offer.validUntil) > ticket.until)
        )
          throw new PartnerError('invalid', 'validity')
        applyCommand(view, command, now)
        if (updatesOffer) view.offerRevision = revision + 1
        view.updatedAt = new Date(now).toISOString()
        keys.push(key)
        await tx.put(ref, ticket)
        return view
      })
    },
  }
}
