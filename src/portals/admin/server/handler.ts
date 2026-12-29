import { pbx } from './pbx.js'
import { ACTIVITY_HEADER, ApiError, linkStates, RESOURCE_PERMISSION, type LinkTarget, type Permission, type Resource } from '../../../../shared/contracts/admin/index.js'
import { scrub } from './redact.js'
import { audit, authenticate, matrix, view, type Actor } from './access.js'
import { act } from './actions.js'
import { login, logout, verify, type Context } from './auth.js'
import { BASE, failure, fromConsole, json, readBody, readSessionCookie } from './http.js'
import { accept, cancel, confirm } from './invites.js'
import { list, LISTABLE, type Listable } from './lists.js'
import { indexInUse, listRecords, RECORD_LISTS, requestView, unavailable, type RecordList } from './records.js'
import { overview } from './snapshot.js'
import type { AdminServerOptions, StoreTx } from './ports.js'

const PUBLIC: Record<string, (context: Context) => Promise<Response>> = {
  '/auth/login': login, '/auth/verify': verify, '/auth/logout': logout,
  '/auth/invite/accept': accept, '/auth/invite/confirm': confirm, '/auth/invite/cancel': cancel,
}

/** A card is a link only when the list behind it can be read. */
const linkFor = (options: AdminServerOptions) => (target: LinkTarget) => unavailable(options)[target] ?? 'open'

function decoded(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    throw new ApiError('not_found')
  }
}

interface Route {
  /** Checked against the caller's current role before `run`. */
  needs?: Permission
  run?: (tx: StoreTx, actor: Actor) => Promise<Response | (() => Promise<Response>)>
}

/** Why a source is being refused is the owner's to know and to act on; others see only that the reading is a part. */
function ownersOnly<T extends { stopped?: unknown }>(actor: Actor, { stopped, ...reply }: T) {
  return actor.staff.role === 'owner' && stopped ? { ...reply, stopped } : reply
}

function route(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>, options: AdminServerOptions, now: () => number, sessionValue: string): Route | undefined {
  const get = method === 'GET'
  if (path === '/pbx') return { needs: 'comms.view', run: (tx, actor) =>
    pbx(tx, actor, options, get ? undefined : body, now, sessionValue) }
  if (get && path === '/session') return { run: async (_tx, actor) => json(view(actor, options)) }
  if (get && path === '/roles') return { needs: 'staff.view', run: async (tx) => json(await matrix(tx)) }
  // Each action checks its own permission, so that refusals are audited.
  if (!get && path === '/actions') return { run: (tx, actor) => act(tx, options, actor, body, now) }
  // Sources are read after the transaction, so a slow one never holds the store.
  if (get && path === '/snapshot') return { needs: 'dashboard.view', run: async (_tx, actor) => async () => json(ownersOnly(actor, await overview(options, actor.permissions, query, linkStates(actor.permissions, linkFor(options)), now))) }
  // Known to the contract but not connected to any data source: permission first, then `not_found`.
  const live = options.live
  if (get && live && path.startsWith('/live/')) {
    const sections = { home: 'dashboard.view', system: 'system.view', comms: 'comms.view', ai: 'ai.view', support: 'support.view', finance: 'finance.view' } as const
    const section = path.slice(6) as keyof typeof sections
    if (Object.hasOwn(sections, section)) return {
      needs: sections[section],
      run: async (_tx, actor) => async () => json(await live(section, actor.permissions)),
    }
  }
  if (get && path === '/alerts') return { needs: 'dashboard.view' }
  if (get && path === '/system') return { needs: 'system.view' }
  // Which index is read is the owner's own setting: anyone else gets the same answer whatever it is, and unasked.
  if (get && path === '/index') return { run: async (_tx, actor) => actor.staff.role === 'owner' ? async () => json(await indexInUse(options)) : json({}) }
  const request = get ? /^\/requests\/([^/]+)$/.exec(path) : null
  if (request) return { needs: 'requests.view', run: async (_tx, actor) => async () => json(await requestView(options, actor.permissions, decoded(request[1]!))) }
  const reveal = !get && /^\/users\/([^/]+)\/reveal$/.exec(path)
  if (reveal) return {
    needs: 'pii.reveal',
    run: async (tx, actor) => {
      const contact = options.sources?.contact
      if (!contact) return failure('not_found')
      const id = decoded(reveal[1]!)
      if (!/^(?:(?:pt|wa)_[a-p]{20}|us_[a-zA-Z_-]{21})$/.test(id)) return failure('not_found')
      const permission = id.startsWith('pt_') ? 'partners.view' : 'users.view'
      if (actor.staff.role !== 'owner' || !actor.permissions.includes(permission)) return failure('forbidden')
      const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
      if (reason.length < 5 || reason.length > 160 || scrub(reason) !== reason || /[\r\n]/.test(reason)) return failure('invalid')
      await audit(tx, now(), actor.staff, 'pii.reveal.request', id, reason, 'ok')
      return async () => json(await contact(id))
    },
  }
  if (!get && path === '/ai/playground') return { needs: 'ai.playground' }
  const resource = !get && path.startsWith('/list/') ? path.slice('/list/'.length) : ''
  if (RECORD_LISTS.includes(resource as RecordList)) return {
    needs: RESOURCE_PERMISSION[resource as Resource],
    run: async (_tx, actor) => async () => json(ownersOnly(actor, await listRecords(options, actor.permissions, resource as RecordList, body))),
  }
  if (Object.hasOwn(RESOURCE_PERMISSION, resource)) return {
    needs: RESOURCE_PERMISSION[resource as Resource],
    run: LISTABLE.includes(resource as Listable) ? async (tx) => json(await list(tx, resource as Listable, body, now())) : undefined,
  }
  return undefined
}

export function createAdminHandler(options: AdminServerOptions): (request: Request) => Promise<Response> {
  const now = options.now ?? Date.now

  async function handle(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url)
    if (!pathname.startsWith(`${BASE}/`)) return failure('not_found')
    const path = pathname.slice(BASE.length)
    const { method } = request
    if ((method !== 'GET' && method !== 'POST') || !fromConsole(request, options.origin)) return failure('forbidden')
    const body = method === 'POST' ? await readBody(request) : {}

    if (method === 'POST' && Object.hasOwn(PUBLIC, path))
      return PUBLIC[path]!({ options, request, body, ip: options.clientIp(request), now })

    const value = readSessionCookie(request)
    if (!value) return failure('unauthenticated')
    const answer = await options.store.transaction(async (tx) => {
      // A dead session is removed here, so answer rather than throw: throwing would undo the removal.
      // The console polls all day. Only a request it marks as following real input counts as someone being there.
      const actor = await authenticate(tx, value, now(), request.headers.get(ACTIVITY_HEADER) === 'user')
      if (!actor) return failure('unauthenticated')
      const found = route(method, path, searchParams, body, options, now, value)
      if (found?.needs && !actor.permissions.includes(found.needs)) return failure('forbidden')
      return found?.run ? found.run(tx, actor) : failure('not_found')
    })
    return typeof answer === 'function' ? answer() : answer
  }

  return async (request) => {
    try {
      return await handle(request)
    } catch (error) {
      if (error instanceof ApiError) return failure(error.code)
      options.onError?.(error)
      return failure('server')
    }
  }
}
