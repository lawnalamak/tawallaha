import { z } from 'zod'
import { offerSchema, type Command } from '../../shared/contracts/personal/index.js'
import { Rejected } from './commands.js'
import { fail, json, empty, sha256, type Env } from './env.js'
import { canMail, sendMail } from './mail.js'
import { event } from './records.js'
import type { State } from './state.js'

const host = 'https://tawallaha.internal'
export async function partnerMail(env: Env, request: Request) {
  if (!canMail(env)) return fail(503, 'mail')
  if (request.method === 'GET') return json({ ready: true })
  if (request.method !== 'POST') return fail(405, 'method')
  const body = z
    .strictObject({ to: z.email().max(120), code: z.string().regex(/^\d{6}$/) })
    .safeParse(await request.json())
  if (!body.success) return fail(400, 'invalid')
  const ok = await sendMail(
    env,
    body.data.to,
    'رمز دخول بوابة شركاء تولاها',
    'رمز الدخول لبوابة الشركاء فقط: ' +
      body.data.code +
      '\nصالح لعشر دقائق. لا تشاركه مع أحد. إذا لم تطلبه فتجاهله.',
  )
  return ok ? empty() : fail(503, 'mail')
}

export async function providersReady(env: Env) {
  if (!env.PARTNERS || !canMail(env)) return false
  try {
    const response = await env.PARTNERS.fetch(
      new Request(host + '/ready', { signal: AbortSignal.timeout(2500) }),
    )
    return response.ok && ((await response.json()) as { offers?: boolean }).offers === true
  } catch {
    return false
  }
}

async function exchange(env: Env, data: unknown) {
  if (!env.PARTNERS) throw new Rejected('unavailable', 503)
  const response = await env.PARTNERS.fetch(
    new Request(host + '/opportunities', {
      method: 'POST',
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(4500),
    }),
  )
  if (!response.ok) throw new Rejected('unavailable', 503)
  return response.json()
}

const wire = offerSchema
  .omit({ requestId: true })
  .extend({
    batch: z.uuid(),
    id: z.uuid(),
    revision: z.number().int().positive(),
    start: z.iso.datetime(),
    minutes: z.number().int().positive(),
    state: z.enum(['active', 'withdrawn', 'expired']),
  })
  .strict()
const receipt = z.object({ count: z.number().int().min(0).max(5), until: z.number().int() })
export type Invitation = {
  batch: string
  requestId: string
  until: number
  count: number
  pending?: string
}

export async function invite(
  env: Env,
  state: State,
  command: Extract<Command, { type: 'request.quotes' }>,
  save: () => Promise<void>,
) {
  const r = state.requests.find((r) => r.id === command.requestId)
  if (!r || !['received', 'searching', 'problem', 'offers', 'contacting'].includes(r.status))
    throw new Rejected('closed')
  const now = Date.now()
  const fingerprint = await sha256(JSON.stringify([command.city, command.service, command.need]))
  const pending = state.groups?.find((g) => g.requestId === r.id && g.pending)
  if (pending && pending.pending !== fingerprint) await removeGroups(env, state, r.id)
  const groups = (state.groups ??= [])
  let group = groups.find((g) => g.requestId === r.id)
  if (group && !group.pending) throw new Rejected('already_sent')
  state.quoteAttempts = (state.quoteAttempts ?? []).filter((t) => now - t < 3600000)
  if (state.quoteAttempts.length >= 15 || (!group && groups.length >= 10))
    throw new Rejected('limit', 429)
  state.quoteAttempts.push(now)
  // Store the opaque routing key first. Retrying an interrupted request reuses the same invitations.
  if (!group) {
    group = {
      batch: crypto.randomUUID(),
      requestId: r.id,
      count: 0,
      pending: fingerprint,
      until: now + 7 * 86400000,
    }
    groups.push(group)
  }
  await save()
  const { count, until } = receipt.parse(
    await exchange(env, {
      op: 'invite',
      batch: group.batch,
      city: command.city,
      service: command.service,
      need: command.need,
    }),
  )
  group.until = until
  group.count = count
  delete group.pending
  if (count) event(r, 'sent', 'contacting')
  else state.groups = groups.filter((g) => g !== group)
  r.invited = count
}

export async function removeGroups(env: Env, state: State, id?: string) {
  const list = (state.groups ?? []).filter((g) => !id || g.requestId === id)
  if (!list.length) return
  await exchange(env, { op: 'remove', batches: list.map((g) => g.batch) })
  state.groups = (state.groups ?? []).filter((g) => !list.includes(g))
  for (const r of state.requests) if (!id || r.id === id) delete r.invited
  for (const o of state.offers)
    if ((!id || o.requestId === id) && o.state === 'active') o.state = 'withdrawn'
}

export async function refreshOffers(env: Env, state: State) {
  const groups = state.groups ?? []
  if (!groups.length) return false
  const closed = groups.filter(
    (g) =>
      !state.requests.some(
        (r) => r.id === g.requestId && !['cancelled', 'completed', 'paused'].includes(r.status),
      ),
  )
  if (closed.length) await exchange(env, { op: 'remove', batches: closed.map((g) => g.batch) })
  const live = groups.filter((g) => !closed.includes(g) && g.until > Date.now())
  let changed = live.length !== groups.length
  if (changed) {
    for (const r of state.requests)
      if (groups.some((g) => g.requestId === r.id) && !live.some((g) => g.requestId === r.id)) {
        delete r.invited
        for (const offer of state.offers) {
          if (offer.requestId === r.id && offer.state === 'active')
            offer.state = closed.some((g) => g.requestId === r.id) ? 'withdrawn' : 'expired'
        }
        if (['contacting', 'offers'].includes(r.status)) r.status = 'received'
      }
    state.groups = live
  }
  if (!live.length) return changed
  const data = await exchange(env, { op: 'read', batches: live.map((g) => g.batch) })
  const { results } = z.object({ results: z.array(wire).max(50) }).parse(data)
  for (const item of results) {
    const group = live.find((g) => g.batch === item.batch)
    if (!group) continue
    const r = state.requests.find((r) => r.id === group.requestId)
    if (!r) continue
    const old = state.offers.find((o) => o.id === item.id)
    if (
      old &&
      (old.requestId !== r.id ||
        (old.revision ?? 0) > item.revision ||
        // A delayed read must never revive a withdrawn or expired quote.
        (old.revision === item.revision && (old.state === item.state || old.state !== 'active')))
    )
      continue
    const offer = offerSchema.parse({
      ...item,
      requestId: r.id,
      saved: old?.saved ?? false,
      previousPrice:
        old && old.currency === item.currency && old.priceKind === item.priceKind
          ? old.price !== item.price
            ? old.price
            : old.previousPrice
          : undefined,
      scheduledStart: item.start,
      durationMinutes: item.minutes,
    })
    state.offers = [...state.offers.filter((o) => o.id !== item.id), offer].slice(-100)
    changed = true
    event(
      r,
      old ? 'offer_updated' : 'offer_received',
      state.offers.some((o) => o.requestId === r.id && o.state === 'active') ? 'offers' : 'contacting',
    )
    if (offer.state !== 'active') continue
    const dedupeKey = 'quote:' + offer.id + ':' + item.revision
    if (!state.notifications.some((n) => n.dedupeKey === dedupeKey))
      state.notifications = [
        {
          id: crypto.randomUUID(),
          dedupeKey,
          type: 'new_offer' as const,
          requestId: r.id,
          title: offer.provider.name + ' · ' + r.title.slice(0, 100),
          at: offer.receivedAt,
          read: false,
        },
        ...state.notifications,
      ].slice(0, 150)
  }
  return changed
}
