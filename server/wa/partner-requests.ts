// The WhatsApp side of shared/contracts/partner/whatsapp.ts.
// Reachable only over a Service Binding to the named export `partnerRequests`: the public `fetch`
// of the worker never routes here. It reads and writes the WhatsApp record and keeps no copy.
import { z } from 'zod'
import { CURRENCIES } from '../../shared/contracts/partner/common.js'
import type { WaApply, WaRefusal, WaRequest } from '../../shared/contracts/partner/whatsapp.js'
import type { Invitation, Profile } from './network.js'
import { networkOn } from './network.js'
import { phoneRoute } from './partner-phone.js'
import { registryRoute } from './partner-registry.js'
import { bidResponse } from './provider-bids.js'
import type { Collection } from './tasks.js'
import type { Environment } from './worker.js'

const number = z.string().regex(/^[1-9]\d{6,14}$/)
const partner = z.strictObject({ businessId: z.string().min(1).max(80), whatsapp: number })
const opaque = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const offer = z.strictObject({
  kind: z.enum(['total', 'visit']),
  price: z.number().positive(),
  currency: z.enum(CURRENCIES),
  slot: z.strictObject({ ar: z.string().min(1).max(200), en: z.string().min(1).max(200) }),
  validUntil: z.number().int().positive(),
})
const inputs = {
  list: z.strictObject({ partner }),
  get: z.strictObject({ partner, id: opaque }),
  apply: z.strictObject({
    partner,
    id: opaque,
    key: z.string().min(1).max(200),
    command: z.enum(['send_offer', 'revise_offer']),
    consent: z.literal(true),
    offer,
  }),
}

const STATUS: Record<WaRefusal, number> = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  existing_offer: 409,
  expired: 410,
  invalid: 422,
  validity_too_short: 422,
  rate_limited: 429,
}
const json = (status: number, value: unknown) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
const refuse = (error: WaRefusal) => json(STATUS[error], { error })
/** Not a refusal: the portal treats it as an unknown outcome and resends the same key. */
const unknown = () => new Response(null, { status: 503 })

// ---- Inside the partner's own room ----

type Indexed = { ticket: string; owner: string; at: number }

export function portalInvitations(
  s: { expires: number; profile?: Profile } | undefined,
  whatsapp: string,
  now: number,
): Indexed[] {
  if (!s || s.expires <= now || s.profile?.number !== whatsapp) return []
  return s.profile.invitations.flatMap((i) =>
    i.owner ? [{ ticket: i.id, owner: i.owner, at: i.at }] : [],
  )
}

// ---- Inside the customer's room ----

/** The text the customer approved for sharing, less any number, link or address typed into it. */
const redact = (text: string) =>
  text
    .replace(/(?:https?:\/\/|www\.)\S+/giu, '…')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/gu, '…')
    .replace(/\+?\p{Nd}(?:[\s.()-]*\p{Nd}){6,}/gu, '…')

export type RoomRequest = Omit<WaRequest, 'id' | 'code' | 'receivedAt'> & {
  /** The invitation's own availability key; never leaves the worker. */
  key: string
  /** How the asked write key compares with what this invitation already stored. */
  prior: 'same' | 'different' | null
}
export type RoomAsk = {
  ticket: string
  provider: string
  write?: { key: string; print: string }
  apply?: Pick<WaApply, 'command' | 'offer'>
}
export type RoomAnswer = { result: 'ok' | 'applied' | 'replayed' | WaRefusal; request?: RoomRequest }

/** This provider's invitation on a request that is still open to it, or nothing. */
export function invitationOf(c: Collection | undefined, ask: RoomAsk, now: number) {
  if (!c || c.expires <= now) return
  return c.invites?.find((i) => i.id === ask.ticket && i.provider === ask.provider)
}

export function roomRequest(c: Collection, invite: Invitation, ask: RoomAsk): RoomRequest {
  const o = c.offers.find((x) => x.nonce === invite.id)
  const chosen = c.appointment?.ticket === invite.id
  const prior = invite.writes?.find((w) => w.key === ask.write?.key)
  return {
    key: invite.key,
    prior: prior ? (prior.print === ask.write!.print ? 'same' : 'different') : null,
    expiresAt: c.expires,
    language: c.language.slice(0, 8),
    summary: redact(c.summary).slice(0, 4000),
    discountRequested: !!invite.requested && !invite.revised,
    offer: o
      ? {
          key: o.portalKey ?? null,
          kind: o.kind,
          price: o.price,
          currency: o.currency as NonNullable<WaRequest['offer']>['currency'],
          slot: o.slot,
          ...(o.submittedAt ? { sentAt: o.submittedAt } : {}),
          ...(o.previousPrice ? { previousPrice: o.previousPrice } : {}),
          withdrawn: !!o.withdrawn,
        }
      : null,
    stage: chosen ? c.appointment!.stage : null,
    closed: !chosen && !!c.appointment && c.appointment.stage !== 'review',
  }
}

/**
 * Writes one offer through the same rules as the private web form. The caller saves the record when
 * the result is 'applied', in the same turn as this call, so the key and the offer land together.
 */
export function roomApply(
  c: Collection,
  invite: Invitation,
  write: { key: string; print: string },
  { command, offer: sent }: Pick<WaApply, 'command' | 'offer'>,
  now: number,
): 'applied' | 'replayed' | WaRefusal {
  const prior = invite.writes?.find((w) => w.key === write.key)
  if (prior) return prior.print === write.print ? 'replayed' : 'conflict'
  const original = c.offers.find((o) => o.nonce === invite.id)
  if (original && command === 'send_offer') return 'existing_offer'
  if (!original && command === 'revise_offer') return 'conflict'
  if (sent.validUntil < c.expires) return 'validity_too_short'
  if (c.appointment && c.appointment.stage !== 'review') return 'conflict'
  const form = new URLSearchParams({
    kind: sent.kind,
    currency: sent.currency,
    price: String(sent.price),
    slot: sent.slot[c.language === 'ar' ? 'ar' : 'en'],
    agree: 'yes',
  })
  const { status } = bidResponse(c, invite, form, now)
  // 200 means the record kept the earlier offer: a revision nobody asked for.
  if (status !== 201) return status === 400 ? 'invalid' : status === 409 ? 'conflict' : 'existing_offer'
  const written = c.offers.find((o) => o.nonce === invite.id)!
  written.portalKey = write.key
  // The contract carries no new consent, so only what the partner already chose is kept.
  if (original?.contact) written.contact = original.contact
  if (original?.coordinate) written.coordinate = original.coordinate
  invite.writes = [...(invite.writes ?? []), write]
  return 'applied'
}

// ---- The private entrypoint ----

async function ask<T>(env: Environment, room: unknown, path: string, body: unknown) {
  const r = await env.CHATS.get(room).fetch(
    new Request('https://chat.internal' + path, { method: 'POST', body: JSON.stringify(body) }),
  )
  if (!r.ok) throw Error('room did not answer')
  return (await r.json()) as T
}

/** Opaque and stable. The ticket is 128 random bits, so its digest reveals nothing about it. */
async function requestId(ticket: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('tawallaha/partner-request/v1\n' + ticket),
  )
  return (
    'rq_' + [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  )
}

async function readBody(req: Request) {
  if (!req.body || Number(req.headers.get('content-length')) > 8192) return
  const text = await req.text()
  if (text.length > 8192) return
  try {
    return JSON.parse(text) as unknown
  } catch {
    return
  }
}

async function handle(req: Request, env: Environment) {
  const registry = new URL(req.url).pathname.match(/^\/v1\/partner\/(find|register)$/)?.[1] as
    'find' | 'register' | undefined
  if (req.method === 'POST' && registry)
    return networkOn(env) ? registryRoute(registry, await readBody(req), env) : unknown()
  const phone = new URL(req.url).pathname.match(
    /^\/v1\/partner\/phone\/(start|claim|code\/send|code\/verify)$/,
  )?.[1] as 'start' | 'claim' | 'code/send' | 'code/verify' | undefined
  if (req.method === 'POST' && phone)
    return networkOn(env) ? phoneRoute(phone, await readBody(req), env) : unknown()
  const route = new URL(req.url).pathname.match(/^\/v1\/(list|get|apply)$/)?.[1] as
    keyof typeof inputs | undefined
  if (req.method !== 'POST' || !route) return refuse('not_found')
  if (!networkOn(env)) return unknown()
  const parsed = inputs[route].safeParse(await readBody(req))
  if (!parsed.success) return refuse('invalid')
  const { whatsapp } = parsed.data.partner
  // The same room the webhook opens for this number: the number is the partner's identity here.
  const own = env.CHATS.idFromName(env.WABA_ID + '/' + env.PHONE_ID + '/' + whatsapp)
  const provider = String(own)
  const invitations = await ask<Indexed[]>(env, own, '/portal/invitations', { number: whatsapp })

  const room = (owner: string, body: RoomAsk) =>
    ask<RoomAnswer>(env, env.CHATS.idFromString(owner), '/portal/request', body)
  const wire = async (invitation: Indexed, { key, prior, ...request }: RoomRequest) => ({
    id: await requestId(invitation.ticket),
    code: invitation.ticket.slice(0, 8),
    receivedAt: invitation.at,
    ...request,
  })

  if (route === 'list') {
    const requests = []
    for (const invitation of invitations) {
      const { request } = await room(invitation.owner, { ticket: invitation.ticket, provider })
      if (request) requests.push(await wire(invitation, request))
    }
    return json(200, { requests })
  }

  const { id } = parsed.data as z.infer<typeof inputs.get>
  let found: Indexed | undefined
  for (const invitation of invitations)
    if ((await requestId(invitation.ticket)) === id) found = invitation
  if (!found) return refuse('not_found')
  const base = { ticket: found.ticket, provider }

  if (route === 'get') {
    const { request } = await room(found.owner, base)
    return request ? json(200, { request: await wire(found, request) }) : refuse('not_found')
  }

  const { key, command, offer } = parsed.data as z.infer<typeof inputs.apply>
  const write = {
    key,
    print: JSON.stringify([
      command,
      offer.kind,
      offer.price,
      offer.currency,
      offer.slot.ar,
      offer.slot.en,
      offer.validUntil,
    ]),
  }
  const before = (await room(found.owner, { ...base, write })).request
  if (!before) return refuse('expired')
  if (before.prior === 'different') return refuse('conflict')
  if (before.prior === 'same')
    return json(200, { outcome: 'replayed', request: await wire(found, before) })
  // The web form's own check: still active, same activation, inside the service window.
  const available = await env.CHATS.get(own).fetch(
    new Request('https://chat.internal/available', {
      method: 'POST',
      body: JSON.stringify({ key: before.key, ticket: found.ticket, contact: false }),
    }),
  )
  if (available.status === 404) return refuse('expired')
  if (available.status === 403) return refuse('forbidden')
  if (!available.ok) return unknown()
  const after = await room(found.owner, { ...base, write, apply: { command, offer } })
  if (after.result !== 'applied' && after.result !== 'replayed')
    return refuse(after.result === 'ok' ? 'conflict' : after.result)
  return json(200, { outcome: after.result, request: await wire(found, after.request!) })
}

export const partnerRequests = {
  async fetch(req: Request, env: Environment) {
    try {
      return await handle(req, env)
    } catch {
      return unknown()
    }
  },
}
