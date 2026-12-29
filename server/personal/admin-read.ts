import { ask, json, sha256, type Env } from './env.js'
import type { Profile, State } from './state.js'

const gate = 'admin-active-v1'
export const remember = (env: Env, id: string, forget = false) =>
  ask(env.GATES, gate, forget ? 'activity.forget' : 'activity.note', { id })

const opaque = async (prefix: string, id: string) =>
  prefix + (await sha256('admin-v1/' + prefix + id)).slice(0, 21).replace(/[0-9]/g, d => 'abcdefghij'[Number(d)]!)
const status = {
  received: 'new', searching: 'searching', contacting: 'contacting', offers: 'offers_received',
  confirmed: 'coordinated', in_progress: 'in_progress', completed: 'completed', paused: 'paused',
  cancelled: 'cancelled', problem: 'stuck',
} as const

export async function overview(profile: Profile, state: State) {
  if (profile.reviewer) return null
  const userId = await opaque('us_', profile.id)
  const language = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(state.language || '') ? state.language : undefined
  const requests = await Promise.all([...state.requests]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 25)
    .map(async r => {
      const id = await opaque('rq_', profile.id + '/' + r.id)
      const offers = state.offers.filter(o => o.requestId === r.id).map(o => ({
        price: o.price, currency: o.currency, kind: o.priceKind,
        at: Date.parse(o.receivedAt), withdrawn: o.state === 'withdrawn',
      }))
      const approvals = state.approvals.filter(a => a.requestId === r.id && a.state !== 'expired'
        && !(a.state === 'pending' && a.expiresAt && Date.parse(a.expiresAt) <= Date.now()))
        .map(a => ({ decision: a.state === 'declined' ? 'rejected' : a.state, at: Date.parse(a.createdAt) }))
      return {
        id, userId, language, status: approvals.some(a => a.decision === 'pending') && !['completed','cancelled'].includes(r.status)
          ? 'awaiting_approval' : status[r.status],
        createdAt: Date.parse(r.createdAt), updatedAt: Date.parse(r.updatedAt),
        offersCount: offers.filter(o => !o.withdrawn).length, extras: { offers, approvals },
      }
    }))
  return { user: { id: userId, language, phone: profile.phoneMasked, city: profile.city || undefined, status: 'active', createdAt: profile.registeredAt, requests: state.requests.length }, requests, queued: state.queue.length }
}

export async function activity(env: Env, contact?: string) {
  const entries = await ask<{ id: string; at: number }[]>(env.GATES, gate, 'activity.recent')
  if (!Array.isArray(entries)) throw Error('activity unavailable')
  if (contact !== undefined) {
    if (!/^us_[a-zA-Z_-]{21}$/.test(contact)) return json(null, 404)
    const ids = await Promise.all(entries.map(e => opaque('us_', e.id)))
    const item = entries[ids.indexOf(contact)]
    if (!item) return json(null, 404)
    const result = await ask(env.ACCOUNTS, item.id, 'admin-contact')
    return result ? json(result) : json(null, 404)
  }
  const rows = []
  let missed = 0
  for (let i = 0; i < entries.length; i += 5) {
    const batch = await Promise.allSettled(entries.slice(i, i + 5).map(async ({ id, at }) => {
      const item = await ask<Awaited<ReturnType<typeof overview>>>(env.ACCOUNTS, id, 'admin-summary')
      if (item && !item.user) throw Error('account unavailable')
      return item && { ...item, user: { ...item.user, lastActiveAt: at } }
    }))
    for (const result of batch) {
      if (result.status === 'rejected') missed++
      else if (result.value) rows.push(result.value)
    }
  }
  const reports = await ask<{ items: { kind?: string; at: string; stars?: number }[] }>(env.GATES,'reports','inbox.list')
    .then(({ items }) => items.filter(r => r.kind === 'rating' || r.kind === 'report')
      .map(r => ({ kind: r.kind, at: Date.parse(r.at), stars: r.kind === 'rating' ? r.stars : undefined })))
    .catch(() => null)
  return json({ rows, missed, reports, asOf: Date.now() })
}
