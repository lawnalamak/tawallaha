import { ask, json, sha256, type Env } from './env.js'
import type { Profile, State } from './state.js'

const gate = 'admin-active-v1'
type Summary = NonNullable<Awaited<ReturnType<typeof overview>>>['user']
export type Listing = { id: string; at: number; user: Summary }
export async function remember(env: Env, profile: Profile, state: State, forget = false) {
  const id = profile.id
  if (forget || profile.reviewer)
    return ask(env.GATES, gate, 'activity.forget', { id, key:await opaque('us_', id) })
  return ask(env.GATES, gate, 'activity.note', { id, user:await userSummary(profile, state) })
}

const opaque = async (prefix: string, id: string) =>
  prefix + (await sha256('admin-v1/' + prefix + id)).slice(0, 21).replace(/[0-9]/g, d => 'abcdefghij'[Number(d)]!)
const status = {
  received: 'new', searching: 'searching', contacting: 'contacting', offers: 'offers_received',
  confirmed: 'coordinated', in_progress: 'in_progress', completed: 'completed', paused: 'paused',
  cancelled: 'cancelled', problem: 'stuck',
} as const

async function userSummary(profile: Profile, state: State) {
  const userId = await opaque('us_', profile.id)
  const language = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(state.language || '') ? state.language : undefined
  return { id:userId, language, phone:profile.phoneMasked, city:profile.city || undefined,
    status:'active', createdAt:profile.registeredAt, requests:state.requests.length }
}

export async function overview(profile: Profile, state: State) {
  if (profile.reviewer) return null
  const user = await userSummary(profile, state)
  const {id:userId,language} = user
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
  return { user, requests, queued: state.queue.length }
}

export async function activity(env: Env, contact?: string) {
  const entries = await ask<{ id: string; at: number }[]>(env.GATES, gate, 'activity.recent')
  if (!Array.isArray(entries)) throw Error('activity unavailable')
  if (contact !== undefined) {
    if (!/^us_[a-zA-Z_-]{21}$/.test(contact)) return json(null, 404)
    const ids = await Promise.all(entries.map(e => opaque('us_', e.id)))
    const item = entries[ids.indexOf(contact)] ?? await ask<{id:string}|null>(env.GATES,gate,'directory.get',{ key:contact })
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
  const inbox = await ask<{ items: { account?:string; kind?: string; at: string; stars?: number }[] }>(env.GATES,'reports','inbox.list')
    .then(r => r.items).catch(() => null)
  const reports = inbox?.filter(r => r.kind === 'rating' || r.kind === 'report')
    .map(r => ({ kind: r.kind, at: Date.parse(r.at), stars: r.kind === 'rating' ? r.stars : undefined })) ?? null
  const saved = await ask<Listing[]>(env.GATES, gate, 'directory.list').catch(() => null)
  // Restore pre-index references only if the account still exists. Never infer activity from a dashboard read.
  if (Array.isArray(saved)) {
    const known = new Set(saved.map(r => r.id))
    const candidates = new Map<string,number>()
    for (const entry of inbox ?? []) {
      const time = Date.parse(entry.at)
      if (entry.account && Number.isFinite(time)) candidates.set(entry.account,time)
    }
    for (const e of entries) candidates.set(e.id,e.at)
    const missing = [...candidates].filter(([id]) => !known.has(id) && /^[a-f0-9-]{36}$/.test(id))
    for (const [id,at] of missing.slice(0,4))
      await ask(env.ACCOUNTS,id,'admin-index',{at}).catch(() => { missed++ })
  }
  const directory = Array.isArray(saved) ? saved.map(r => ({ ...r.user, lastActiveAt:r.at })) : null
  return json({ rows, missed, reports, directory, asOf: Date.now() })
}
