/** Client for the proposed partner API (docs/portals/partner/API_REQUIREMENTS.md). */
import { z } from 'zod'
import {
  PartnerError,
  ROUTES,
  dashboard,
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
}

export function httpGateway(base = '', fetcher: typeof fetch = fetch, pollMs = 15_000): PartnerGateway {
  async function call<T>(
    route: readonly [string, string],
    schema: z.ZodType<T>,
    { id, query, body, key }: { id?: string; query?: ListQuery; body?: unknown; key?: string } = {},
  ): Promise<T> {
    const [method, path] = route
    const search = query
      ? '?' + new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))
      : ''
    let response: Response
    try {
      response = await fetcher(base + path.replace(':id', encodeURIComponent(id ?? '')) + search, {
        method,
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new PartnerError('network')
    }
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: string } | null
      throw new PartnerError(byStatus[response.status] ?? 'network', detail?.error)
    }
    const parsed = schema.safeParse(
      response.status === 204 ? undefined : await response.json().catch(() => null),
    )
    // A response outside the contract (for example one carrying extra private fields) is refused.
    if (!parsed.success) throw new PartnerError('invalid', 'bad_response')
    return parsed.data
  }

  return {
    mode: 'live',
    async session() {
      try {
        return await call(ROUTES.session, session.nullable())
      } catch (e) {
        if (e instanceof PartnerError && e.code === 'unauthorized') return null
        throw e
      }
    },
    signOut: () => call(ROUTES.signOut, z.undefined(), { body: {} }),
    workspace: () => call(ROUTES.workspace, workspace),
    act: (action: WorkspaceAction, key) => call(ROUTES.act, workspace, { body: action, key }),
    dashboard: () => call(ROUTES.dashboard, dashboard),
    list: (query) => call(ROUTES.list, listResult, { query }),
    get: (id) => call(ROUTES.get, partnerRequest, { id }),
    command: (id, command: RequestCommand, key) =>
      call(ROUTES.command, partnerRequest, { id, body: command, key }),
    subscribe(listener) {
      const timer = setInterval(listener, pollMs)
      return () => clearInterval(timer)
    },
  }
}
