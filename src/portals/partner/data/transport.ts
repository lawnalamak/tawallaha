/** How every partner API request is sent and how its answer is judged. */
import { z } from 'zod'
import {
  IDENTITY_HEADER,
  OFFER_REVISION_PARAM,
  OFFER_SEEN_PARAM,
  PartnerError,
  type ErrorCode,
  type ListQuery,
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

export type CallOptions = {
  id?: string
  query?: ListQuery
  body?: unknown
  key?: string
  seen?: string
  /** Ask for the record's count of offer changes (offer-seen.ts). */
  counted?: boolean
  /**
   * Marks session and sign-in routes. There a 404 or an unexpected answer means the service is not
   * there, not that an item is missing.
   */
  entry?: boolean
  /** A 404 means "not found" only when the body says so; otherwise the route is missing. */
  named404?: boolean
}

/** `screen` is the identity a signed-in screen was drawn for, or null before sign-in. */
export function transport(base: string, fetcher: typeof fetch, screen: string | null) {
  return async function call<T>(
    route: readonly [string, string],
    schema: z.ZodType<T>,
    { id, query, body, key, seen, counted, entry, named404 }: CallOptions = {},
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
}
