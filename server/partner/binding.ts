/**
 * The portal's RequestSource over the Service Binding of shared/contracts/partner/whatsapp.ts.
 * It keeps no copy of any request, and fills no field the WhatsApp record does not have.
 */
import { z } from 'zod'
import { PartnerError, type ErrorCode, type PartnerRequest } from '../../shared/contracts/partner'
import {
  waApplied,
  waList,
  waOne,
  type WaApply,
  type WaPartner,
  type WaRefusal,
  type WaRequest,
} from '../../shared/contracts/partner/whatsapp'
import type { RequestSource } from './source'

export type Binding = { fetch(url: string, init: RequestInit): Promise<Response> }

const ORIGIN = 'https://wa.internal'
const REFUSED: Record<WaRefusal, [ErrorCode, string?]> = {
  not_found: ['not_found'],
  forbidden: ['forbidden'],
  conflict: ['conflict'],
  existing_offer: ['conflict', 'existing_offer'],
  expired: ['expired'],
  invalid: ['invalid'],
  validity_too_short: ['invalid', 'validity_too_short'],
  rate_limited: ['rate_limited'],
}

const MONTHS = {
  ar: 'يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر'.split(' '),
  en: 'January February March April May June July August September October November December'.split(' '),
}

/** The proposed start as words, in Riyadh time, that the record's free-text slot accepts. */
export function slotText(startsAt: string) {
  const at = new Date(Date.parse(startsAt) + 3 * 3_600_000)
  const [day, month, year] = [at.getUTCDate(), at.getUTCMonth(), at.getUTCFullYear()]
  const time = at.toISOString().slice(11, 16)
  return {
    ar: `${day} ${MONTHS.ar[month]} ${year} الساعة ${time}`,
    en: `${day} ${MONTHS.en[month]} ${year} at ${time}`,
  }
}

/** A customer's own words may hold a number, link or address they did not mean to share here. */
export const redact = (text: string) =>
  text
    .replace(/(?:https?:\/\/|www\.)\S+/giu, '…')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/gu, '…')
    .replace(/\+?\p{Nd}(?:[\s.()-]*\p{Nd}){6,}/gu, '…')
    .trim()

const iso = (ms: number) => new Date(ms).toISOString()

const STAGE_STATE = {
  waiting: 'awaiting_approval',
  confirmed: 'scheduled',
  working: 'in_progress',
  reported: 'awaiting_customer',
  complete: 'completed',
  disputed: 'disputed',
} as const

function stateOf(w: WaRequest): PartnerRequest['state'] {
  if (w.closed) return 'closed'
  if (w.stage && w.stage !== 'review') return STAGE_STATE[w.stage]
  if (!w.offer) return 'new'
  if (w.offer.withdrawn) return 'open'
  return w.discountRequested ? 'negotiating' : 'offered'
}

function offersOf(w: WaRequest): PartnerRequest['offers'] {
  const o = w.offer
  if (!o) return []
  const revision = o.previousPrice ? 2 : 1
  return [
    {
      id: `of_${w.code}_${revision}`,
      revision,
      state: o.withdrawn
        ? 'withdrawn'
        : w.closed
          ? 'not_selected'
          : w.stage && w.stage !== 'review'
            ? 'accepted'
            : 'active',
      sentAt: o.sentAt ? iso(o.sentAt) : null,
      form: 'quick',
      kind: o.kind,
      price: o.price,
      currency: o.currency,
      slot: o.slot,
      startsAt: null,
      durationMinutes: null,
      validUntil: null,
      extras: [],
      terms: '',
      warranty: '',
      note: '',
      attachments: [],
    },
  ]
}

function toPortal(w: WaRequest): PartnerRequest {
  const need = redact(w.summary).slice(0, 2000) || w.code
  return {
    id: w.id,
    reference: w.code,
    // The record has no title: this is the start of the customer's own words.
    title: need.length > 60 ? `${need.slice(0, 59)}…` : need,
    need,
    category: '',
    details: [],
    area: { city: '', district: '' },
    wantedAt: '',
    attachments: [],
    contact: null,
    exactLocation: null,
    branchId: null,
    state: stateOf(w),
    receivedAt: iso(w.receivedAt),
    updatedAt: iso(Math.max(w.receivedAt, w.offer?.sentAt ?? 0)),
    respondBy: iso(w.expiresAt),
    offers: offersOf(w),
    discountRequest: w.discountRequested ? { at: null, message: '', answered: false } : null,
    appointment: null,
    proofs: [],
    rating: null,
    events: [],
  }
}

/**
 * One call over the private binding. A PartnerError is a refusal listed in `refused`. Any other
 * rejection leaves the outcome unknown.
 */
export async function callRecord<T, R extends string>(
  binding: Binding | undefined,
  route: string,
  body: object,
  schema: z.ZodType<T>,
  refused: Record<R, [ErrorCode, string?]>,
  timeoutMs: number,
  origin = ORIGIN,
): Promise<T> {
  if (!binding) throw Error('no binding')
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort()
      reject(Error('the WhatsApp record did not answer'))
    }, timeoutMs)
  })
  const answer = async () => {
    const response = await binding.fetch(`${origin}/v1/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: stop.signal,
    })
    const value: unknown = await response.json()
    if (response.ok) return schema.parse(value)
    const error = (value as { error?: unknown } | null)?.error
    if (response.status < 500 && typeof error === 'string' && Object.hasOwn(refused, error)) {
      const [code, reason]: [ErrorCode, string?] = refused[error as R]
      throw new PartnerError(code, reason)
    }
    throw Error(`the WhatsApp record answered ${response.status}`)
  }
  try {
    return await Promise.race([answer(), late])
  } finally {
    clearTimeout(timer)
  }
}

export function bindingSource(
  binding: Binding | undefined,
  { timeoutMs = 5000 }: { timeoutMs?: number } = {},
): RequestSource {
  const call = <T>(route: string, body: object, schema: z.ZodType<T>) =>
    callRecord(binding, route, body, schema, REFUSED, timeoutMs)

  async function get(partner: WaPartner, id: string) {
    try {
      return toPortal((await call('get', { partner, id }, waOne)).request)
    } catch (error) {
      if (error instanceof PartnerError && error.code === 'not_found') return null
      throw error
    }
  }

  return {
    list: async (partner) => (await call('list', { partner }, waList)).requests.map(toPortal),
    get,
    async apply(partner, id, command, key) {
      // The record keeps no "seen" mark, so opening a request writes nothing.
      if (command.type === 'view') {
        const view = await get(partner, id)
        if (!view) throw new PartnerError('not_found')
        return view
      }
      if (command.type !== 'send_offer' && command.type !== 'revise_offer')
        throw new PartnerError('invalid', 'not_available')
      const { offer } = command
      // Refused rather than dropped: the customer would never see these.
      if (offer.note || offer.terms || offer.warranty || offer.extras.length || offer.attachments.length)
        throw new PartnerError('invalid', 'price_time_only')

      const sent: WaApply = {
        partner,
        id,
        key,
        command: command.type,
        consent: true,
        offer: {
          kind: offer.kind,
          price: offer.price,
          currency: offer.currency,
          slot: slotText(offer.startsAt),
          validUntil: Date.parse(offer.validUntil),
        },
      }
      const { request } = await call('apply', sent, waApplied)
      const stored = request.offer
      if (request.id !== id || !stored) throw Error('the WhatsApp record did not return the offer')
      // Some other offer on the invitation is never this one being sent.
      if (stored.key !== key) throw new PartnerError('conflict', 'existing_offer')
      const asSent =
        !stored.withdrawn &&
        stored.kind === offer.kind &&
        stored.price === offer.price &&
        stored.currency === offer.currency &&
        Object.values(sent.offer.slot).includes(stored.slot)
      if (!asSent) throw Error('the WhatsApp record stored something else')
      return toPortal(request)
    },
  }
}
