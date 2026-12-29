import { ApiError, type Callback, type PartnerRow, type RequestRow, type VoiceSignal } from '../../../../shared/contracts/admin/index.js'
import { audit, authenticate, type Actor } from './access.js'
import type { AdminServerOptions, StoreTx } from './ports.js'
import { json } from './http.js'
import { listRecords, requestView } from './records.js'

const day = 86_400_000
const partnerRef = /^pt_[a-p]{20}$/
const requestRef = /^(?:rq|wr)_[a-zA-Z_-]{4,48}$/
const closed = (c: Callback) => c.stage === 'done' || c.stage === 'cancelled'
function allowed(actor: Actor, write: boolean) {
  if (!actor.permissions.includes('comms.view') || !actor.permissions.includes('partners.view') ||
      !actor.permissions.includes('requests.view') || (write && !actor.permissions.includes('requests.intervene')))
    throw new ApiError('forbidden')
}

// All directory and signaling calls run outside the storage transaction. Only opaque references
// and callback times are kept. A call counts as connected only on the first WebRTC connection.
export async function pbx(tx: StoreTx, actor: Actor, options: AdminServerOptions,
  body: Record<string,unknown> | undefined, now: () => number, cookie: string) {
  allowed(actor, !!body)
  const operator = actor.session.id
  const voice = options.voice
  const at = now()
  if (!body) {
    const items = (await tx.entries('callbacks')).map(([,r]) => r).sort((a,b) => a.due - b.due)
    const calls = (await tx.entries('audit')).map(([,r]) => r)
      .filter(r => (r.action === 'pbx.connected' || r.action === 'pbx.dial') && r.at > at - day)
      .sort((a,b) => b.at - a.at).slice(0,100)
      .map(r => ({ at:r.at, partner:r.target, connected:r.action === 'pbx.connected' }))
    return async () => {
      const [directory, recent, status] = await Promise.all([
        listRecords(options, actor.permissions, 'partners', {pageSize:100}),
        listRecords(options, actor.permissions, 'requests', {pageSize:100,sort:'createdAt',dir:'desc'}).catch(() => null),
        voice?.(operator,{action:'presence'}).catch(() => undefined),
      ])
      const partners = directory.rows as PartnerRow[]
      const requests = (recent?.rows ?? []) as RequestRow[]
      const ready = (status?.ready ?? []).filter(id => partners.some(p => p.id === id))
      return json({ at, items, calls, partners, requests, requestError:!recent,
        incomplete:!!directory.partial || (directory.total ?? 0) > partners.length || !!recent?.partial || (recent?.total ?? 0) > requests.length,
        voice: { state:status?.state ?? 'unavailable', ready } })
    }
  }
  const { action, id, partner, request, due, revision, sdp } = body
  const dueTime = () => {
    if (typeof due !== 'number' || !Number.isSafeInteger(due) || due < at - 60000 || due > at + 180 * day)
      throw new ApiError('invalid')
    return due
  }
  const save = async (store:StoreTx, person:Actor, item:Callback) => {
    await store.put('callbacks', item.id, item)
    await audit(store, now(), person.staff, 'pbx.' + String(action), item.id, item.partner, 'ok')
    return json({ state:'saved', id:item.id })
  }
  if (action === 'claim' || action === 'defer' || action === 'done' || action === 'cancelled') {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new ApiError('invalid')
    const current = await tx.get('callbacks', id)
    if (!current) throw new ApiError('not_found')
    if (closed(current) || current.revision !== revision || (action === 'claim' && current.stage !== 'waiting'))
      throw new ApiError('conflict')
    return save(tx, actor, { ...current, stage:action === 'claim' ? 'working' : action === 'defer' ? 'waiting' : action,
      revision:current.revision + 1, due:action === 'defer' ? dueTime() : current.due, updated:at })
  }
  if (typeof partner !== 'string' || !partnerRef.test(partner)) throw new ApiError('invalid')
  if (request !== undefined && (typeof request !== 'string' || !requestRef.test(request))) throw new ApiError('invalid')
  if (action !== 'create' && action !== 'dial' && action !== 'poll' && action !== 'end' && action !== 'connected')
    throw new ApiError('invalid')
  const checked = <T>(run:(store:StoreTx, person:Actor) => Promise<T>) => options.store.transaction(async store => {
    const person = await authenticate(store, cookie, now(), false)
    if (!person || person.session.id !== operator) throw new ApiError('unauthenticated')
    allowed(person, true)
    return run(store, person)
  })
  return async () => {
    if (action === 'create' || action === 'dial') {
      const directory = await options.sources?.partners?.()
      if (!directory) throw new ApiError('unavailable')
      const company = directory.rows.find(row => row.id === partner)
      if (!company || company.status === 'suspended' || company.status === 'rejected') throw new ApiError('not_found')
      if (request) await requestView(options, actor.permissions, request)
      if (action === 'create') return checked(async (store,person) => {
        const all = await store.entries('callbacks')
        if (all.some(([,r]) => !closed(r) && r.partner === partner && r.request === request)) throw new ApiError('conflict')
        return save(store, person, { id:crypto.randomUUID(), partner, request, due:dueTime(),
          revision:1, updated:now(), stage:'waiting' })
      })
    }
    if (!voice) throw new ApiError('not_connected')
    const signal: VoiceSignal & {first?:boolean} = await voice(operator, { action, partner, id, sdp })
    if ((action === 'dial' && signal.state === 'ring') || (action === 'connected' && signal.first))
      await checked((store,person) => audit(store, now(), person.staff, 'pbx.' + action, partner, 'portal', 'ok'))
    return json(signal)
  }
}
