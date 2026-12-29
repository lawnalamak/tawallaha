import {
  ACTIVITY_HEADER, ApiError, type ActionInput, type AdminApi, type ApiErrorCode, type PlaygroundResult, type Query, type Resource, type Resources, type Page,
} from '../../../../../shared/contracts/admin/index.js'
import { activity as screen, type Activity } from './activity.js'

/** Client for the real server described in docs/portals/admin/API_REQUIREMENTS.md. Sessions are HttpOnly cookies. */
const SERVER_CODES: readonly string[] = ['unauthenticated', 'bad_credentials', 'bad_code', 'bad_invite', 'weak_password', 'expired', 'locked', 'forbidden', 'mfa_required', 'not_found', 'conflict', 'invalid', 'unsafe_retry', 'server', 'unavailable', 'not_connected', 'not_provided']
const STATUS_CODES: Record<number, ApiErrorCode> = { 401: 'unauthenticated', 403: 'forbidden', 429: 'locked' }

export function httpApi(base = '/api/admin', fetcher: typeof fetch = (input, init) => fetch(input, init), activity: Activity = screen): AdminApi {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const touched = activity.pending()
    let response: Response
    try {
      response = await fetcher(`${base}${path}`, {
        method: body === undefined ? 'GET' : 'POST', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15_000),
        headers: { 'x-admin-request': '1', ...(touched ? { [ACTIVITY_HEADER]: 'user' } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new ApiError('offline')
    }
    if (touched && response.ok) activity.reported(touched)
    if (response.status === 204) return undefined as T
    // A proxy or static host may answer 200 with an HTML page: that is a broken server, not data.
    const json = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined
    if (response.ok && json !== undefined) return json as T
    const code = typeof json?.error === 'string' && SERVER_CODES.includes(json.error) ? (json.error as ApiErrorCode) : undefined
    throw new ApiError(code ?? STATUS_CODES[response.status] ?? 'server')
  }
  return {
    switchboard: () => call('/pbx'),
    switchboardAction: input => call('/pbx', input),
    live: (section) => call('/live/' + section),
    session: () => call('/session'),
    login: (email, password) => call('/auth/login', { email, password }),
    verifyCode: (challengeId, code) => call('/auth/verify', { challengeId, code }),
    logout: () => call('/auth/logout', {}),
    acceptInvite: (token, password) => call('/auth/invite/accept', { token, password }),
    confirmEnrollment: (enrollmentId, code) => call('/auth/invite/confirm', { enrollmentId, code }),
    cancelEnrollment: (enrollmentId) => call('/auth/invite/cancel', { enrollmentId }),
    roles: () => call('/roles'),
    list: <R extends Resource>(resource: R, query: Query = {}) => call<Page<Resources[R]>>(`/list/${resource}`, query),
    overview: (query = {}) => call(`/snapshot?${new URLSearchParams(Object.entries(query).filter(([, value]) => value) as [string, string][])}`),
    // No request is made: the server has no contract for rows yet, and the screen should say so.
    records: () => Promise.reject(new ApiError('not_built')),
    request: (id) => call(`/requests/${encodeURIComponent(id)}`),
    indexInUse: () => call('/index'),
    act: (input: ActionInput) => call('/actions', input),
    revealContact: (userId, reason) => call(`/users/${encodeURIComponent(userId)}/reveal`, { reason }),
    alerts: () => call('/alerts'),
    system: () => call('/system'),
    playground: (message, versions) => call<PlaygroundResult[]>('/ai/playground', { message, versions, dryRun: true }),
  }
}
