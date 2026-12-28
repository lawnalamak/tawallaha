/** Client for the proposed partner API (docs/portals/partner/API_REQUIREMENTS.md). */
import { z } from 'zod'
import {
  IDENTITY_HEADER,
  OFFER_REVISION_PARAM,
  OFFER_SEEN_PARAM,
  PartnerError,
  ROUTES,
  dashboard,
  emailChallenge,
  emailResult,
  inviteTarget,
  listResult,
  partnerRequest,
  session,
  workspace,
  type ErrorCode,
  type ListQuery,
  type PartnerGateway,
  type RequestCommand,
  type WorkspaceAction,
} from '../../../../shared/contracts/partner'

const byStatus: Record<number, ErrorCode> = {
  400: 'invalid',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  410: 'expired',
  422: 'invalid',
  429: 'rate_limited',
}

/** A body that is not JSON matches no schema, so an HTML fallback page is never taken as success. */
const NOT_JSON = Symbol()

export function httpGateway(base = '', fetcher: typeof fetch = fetch, pollMs = 15_000): PartnerGateway {
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((listener) => listener())
  return client(base, fetcher, pollMs, listeners, changed, null)
}

/** One view of the service: `screen` is the identity it was drawn for, or null before sign-in. */
function client(
  base: string,
  fetcher: typeof fetch,
  pollMs: number,
  listeners: Set<() => void>,
  changed: () => void,
  screen: string | null,
): PartnerGateway {
  /**
   * `entry` marks session and sign-in routes. There a 404 or an unexpected answer means the service
   * is not there, not that an item is missing.
   */
  async function call<T>(
    route: readonly [string, string],
    schema: z.ZodType<T>,
    {
      id,
      query,
      body,
      key,
      seen,
      counted,
      entry,
      named404,
    }: {
      id?: string
      query?: ListQuery
      body?: unknown
      key?: string
      seen?: string
      /** Ask for the record's count of offer changes (offer-seen.ts). */
      counted?: boolean
      entry?: boolean
      /** A 404 means "not found" only when the body says so; otherwise the route is missing. */
      named404?: boolean
    } = {},
  ): Promise<T> {
    const [method, path] = route
    const params = Object.entries(query ?? {}).map(([k, v]) => [k, String(v)])
    if (seen !== undefined) params.push([OFFER_SEEN_PARAM, seen])
    if (counted) params.push([OFFER_REVISION_PARAM, '1'])
    const search = params.length ? '?' + new URLSearchParams(params) : ''
    let response: Response
    try {
      response = await fetcher(base + path.replace(':id', encodeURIComponent(id ?? '')) + search, {
        method,
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(key ? { 'Idempotency-Key': key } : {}),
          ...(screen ? { [IDENTITY_HEADER]: screen } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new PartnerError('network')
    }
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: string } | null
      const missing = response.status === 404 && (entry || (named404 && detail?.error !== 'not_found'))
      const known = missing ? undefined : byStatus[response.status]
      if (known) throw new PartnerError(known, detail?.error)
      if (entry || named404) throw new PartnerError('unavailable')
      throw new PartnerError('network', detail?.error)
    }
    const value = response.status === 204 ? undefined : await response.json().catch(() => NOT_JSON)
    const parsed = schema.safeParse(value)
    // A response outside the contract (for example one carrying extra private fields) is refused.
    if (!parsed.success)
      throw entry || named404
        ? new PartnerError('unavailable')
        : new PartnerError('invalid', 'bad_response')
    return parsed.data
  }

  const auth = { entry: true }
  /** Screens reload after a write instead of waiting for the next poll. */
  const noted = async <T>(write: Promise<T>) => {
    const result = await write
    changed()
    return result
  }
  return {
    mode: 'live',
    boundTo: (identity) => client(base, fetcher, pollMs, listeners, changed, identity),
    async session() {
      try {
        return await call(ROUTES.session, session.nullable(), auth)
      } catch (e) {
        if (e instanceof PartnerError && e.code === 'unauthorized') return null
        throw e
      }
    },
    async signOut() {
      try {
        await call(ROUTES.signOut, z.undefined(), { body: {}, ...auth })
      } catch (e) {
        // Already signed out on the server is the outcome that was asked for.
        if (!(e instanceof PartnerError && e.code === 'unauthorized')) throw e
      }
      changed()
    },
    emailStart: (email) => call(ROUTES.emailStart, emailChallenge, { body: { email }, ...auth }),
    emailResend: (challengeId) =>
      call(ROUTES.emailResend, emailChallenge, { body: { challengeId }, ...auth }),
    emailVerify: (challengeId, code) =>
      call(ROUTES.emailVerify, emailResult, { body: { challengeId, code }, ...auth }),
    emailRegister: (data, key) => call(ROUTES.emailRegister, session, { body: data, key, ...auth }),
    linkEmailStart: (email) => call(ROUTES.linkEmailStart, emailChallenge, { body: { email }, ...auth }),
    async linkEmailVerify(challengeId, code) {
      await call(ROUTES.linkEmailVerify, z.undefined(), { body: { challengeId, code }, ...auth })
      changed()
    },
    openInvite: (code) => call(ROUTES.openInvite, inviteTarget, { body: { code }, named404: true }),
    workspace: () => call(ROUTES.workspace, workspace),
    act: (action: WorkspaceAction, key) => noted(call(ROUTES.act, workspace, { body: action, key })),
    dashboard: () => call(ROUTES.dashboard, dashboard),
    list: (query) => call(ROUTES.list, listResult, { query }),
    get: (id) => call(ROUTES.get, partnerRequest, { id, counted: true }),
    async command(id, command: RequestCommand, key, seen) {
      try {
        return await noted(call(ROUTES.command, partnerRequest, { id, body: command, key, seen }))
      } catch (error) {
        // The screen is behind the record: read it again before anything else is decided.
        if (error instanceof PartnerError && error.code === 'conflict') changed()
        throw error
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      const timer = setInterval(listener, pollMs)
      return () => {
        listeners.delete(listener)
        clearInterval(timer)
      }
    },
  }
}
