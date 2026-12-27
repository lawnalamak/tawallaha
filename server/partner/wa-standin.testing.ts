/**
 * A stand-in for the WhatsApp side of shared/contracts/partner/whatsapp.ts and registry.ts. Tests
 * only. Offers go through the real `bidResponse` of server/wa, unchanged, so its behaviour is what
 * is tested. The idempotency keys, the partner lookup and the registry by email are what the
 * WhatsApp side still has to build.
 */
import { bidResponse } from '../wa/provider-bids'
import type { Collection } from '../wa/tasks'
import type { Invitation } from '../wa/network'

export type StandInStage = NonNullable<Collection['appointment']>['stage']
type Invited = { id: string; whatsapp: string; at: number; invite: Invitation; c: Collection }
type Applied = { key: string; print: string }

const hex = () => crypto.randomUUID().replaceAll('-', '')
const HOUR = 3_600_000

export function waStandIn(now: () => number = Date.now) {
  const invited = new Map<string, Invited>()
  const applied = new Map<string, Applied[]>()
  /** The key each stored offer was written under, by invitation. */
  const offerKeys = new Map<string, string>()

  const standIn = {
    /** Fail every call. */
    down: false,
    /** Write, then lose the answer. */
    loseReply: false,
    /** A careless WhatsApp side: says "applied" whenever bidResponse answers without an error. */
    naive: false,
    /** Runs between the portal's read and the write. */
    beforeApply: null as null | ((id: string) => void),
    /** Adds these to every request it returns: a WhatsApp side that says too much. */
    leak: null as null | Record<string, unknown>,
    applyCalls: 0,
    writes: 0,
    partners: [] as string[],
    /** The partner registry, by proven address. */
    registered: new Map<string, Record<string, string>>(),

    invite(whatsapp: string, options: { summary?: string; language?: string; id?: string } = {}) {
      const id = options.id ?? `rq_${hex().slice(0, 20)}`
      const invite: Invitation = {
        id: hex(),
        provider: `provider-${whatsapp}`,
        key: hex(),
        name: 'ورشة التجربة',
        state: 'accepted',
      }
      invited.set(id, {
        id,
        whatsapp,
        at: now() - HOUR,
        invite,
        c: {
          token: hex(),
          expires: now() + 5 * HOUR,
          offers: [],
          summary: options.summary ?? 'صيانة مكيف سبليت في الرياض',
          language: options.language ?? 'ar',
        },
      })
      return id
    },
    /** An offer the partner sent inside WhatsApp itself: no portal key. */
    whatsappOffer(id: string, price = 150, slot = 'غدا العصر') {
      const room = invited.get(id)!
      const form = new URLSearchParams({
        slot,
        kind: 'total',
        currency: 'SAR',
        price: String(price),
        agree: 'yes',
      })
      return bidResponse(room.c, room.invite, form, now()).status
    },
    askDiscount(id: string) {
      invited.get(id)!.invite.requested = true
    },
    /** The customer chose this partner's offer, or with `mine` false, someone else's. */
    choose(id: string, stage: StandInStage, mine = true) {
      const room = invited.get(id)!
      room.c.appointment = { stage, ticket: mine ? room.invite.id : hex(), code: '123456' }
    },
    offersOf: (id: string) => invited.get(id)!.c.offers,

    async handle(request: Request): Promise<Response> {
      if (standIn.down) return new Response('upstream error', { status: 500 })
      const path = new URL(request.url).pathname
      if (path.startsWith('/v1/partner/')) return registry(path, await request.json())
      const body = (await request.json()) as {
        partner: { whatsapp: string }
        id: string
        key: string
        command: string
        consent: boolean
        offer: {
          kind: string
          price: number
          currency: string
          slot: { ar: string; en: string }
          validUntil: number
        }
      }
      standIn.partners.push(body.partner.whatsapp)
      const mine = (id: string) => {
        const room = invited.get(id)
        return room && room.whatsapp === body.partner.whatsapp ? room : null
      }
      const refuse = (status: number, error: string) => Response.json({ error }, { status })
      if (path === '/v1/list')
        return Response.json({
          requests: [...invited.values()].filter((r) => r.whatsapp === body.partner.whatsapp).map(wire),
        })
      if (path !== '/v1/get' && path !== '/v1/apply') return new Response(null, { status: 404 })
      if (path === '/v1/apply') standIn.beforeApply?.(body.id)
      const room = mine(body.id)
      if (!room) return refuse(404, 'not_found')
      if (path === '/v1/get') return Response.json({ request: wire(room) })

      standIn.applyCalls++
      const print = JSON.stringify([body.command, body.offer])
      const seen = applied.get(room.invite.id) ?? []
      const same = seen.find((a) => a.key === body.key)
      if (same)
        return same.print === print
          ? Response.json({ outcome: 'replayed', request: wire(room) })
          : refuse(409, 'conflict')
      if (body.offer.validUntil < room.c.expires) return refuse(422, 'validity_too_short')
      const form = new URLSearchParams({
        slot: body.offer.slot[room.c.language === 'ar' ? 'ar' : 'en'],
        kind: body.offer.kind,
        currency: body.offer.currency,
        price: String(body.offer.price),
        agree: body.consent === true ? 'yes' : '',
      })
      const { status } = bidResponse(room.c, room.invite, form, now())
      if (status === 200 && !standIn.naive) return refuse(409, 'existing_offer')
      if (status === 400) return refuse(422, 'invalid')
      if (status >= 400) return refuse(409, 'conflict')
      if (status === 201) {
        standIn.writes++
        offerKeys.set(room.invite.id, body.key)
        applied.set(room.invite.id, [...seen, { key: body.key, print }])
      }
      if (standIn.loseReply) return new Response('lost', { status: 500 })
      return Response.json({ outcome: 'applied', request: wire(room) })
    },
  }

  const registeredWith = new Map<string, string>()

  function registry(path: string, body: unknown) {
    const { key, consent: _consent, ...details } = body as Record<string, string>
    const held = standIn.registered.get(details.email)
    if (path === '/v1/partner/find') return Response.json({ partner: held ?? null, listed: false })
    if (path !== '/v1/partner/register') return new Response(null, { status: 404 })
    if (held && registeredWith.get(key) !== details.email)
      return Response.json({ error: 'already_registered' }, { status: 409 })
    const partner = held ?? { id: `p_${hex()}`, ...details }
    standIn.registered.set(details.email, partner)
    registeredWith.set(key, details.email)
    return standIn.loseReply ? new Response('lost', { status: 500 }) : Response.json({ partner })
  }

  /** Exactly what the record holds about one invitation, and nothing about other providers. */
  function wire({ id, at, invite, c }: Invited) {
    const offer = c.offers.find((o) => o.nonce === invite.id)
    const chosen = c.appointment?.ticket === invite.id
    return {
      id,
      code: invite.id.slice(0, 8),
      receivedAt: at,
      expiresAt: c.expires,
      language: c.language,
      summary: c.summary,
      discountRequested: !!invite.requested && !invite.revised,
      offer: offer
        ? {
            key: offerKeys.get(invite.id) ?? null,
            kind: offer.kind,
            price: offer.price,
            currency: offer.currency,
            slot: offer.slot,
            ...(offer.submittedAt ? { sentAt: offer.submittedAt } : {}),
            ...(offer.previousPrice ? { previousPrice: offer.previousPrice } : {}),
            withdrawn: !!offer.withdrawn,
          }
        : null,
      stage: chosen ? c.appointment!.stage : null,
      closed: !chosen && !!c.appointment && c.appointment.stage !== 'review',
      ...standIn.leak,
    }
  }

  return standIn
}
export type WaStandIn = ReturnType<typeof waStandIn>

/** The stand-in as the binding the adapter is given. */
export const asBinding = (standIn: WaStandIn) => ({
  fetch: (url: string, init: RequestInit) => standIn.handle(new Request(url, init)),
})
