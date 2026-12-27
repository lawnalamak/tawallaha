import { createHash, randomBytes } from 'node:crypto'
import { ApiError, type ApiErrorCode } from '../../../../shared/contracts/admin/index.js'

export const BASE = '/api/admin'
const COOKIE = '__Host-admin_session'
const MAX_BODY = 16 * 1024

const STATUS: Partial<Record<ApiErrorCode, number>> = {
  unauthenticated: 401, bad_credentials: 401, bad_code: 401, expired: 401,
  forbidden: 403, mfa_required: 403, not_found: 404, conflict: 409, locked: 429, server: 500, unavailable: 503, not_connected: 503, not_provided: 422,
}

export const token = () => randomBytes(32).toString('base64url')
/** Secrets handed to a browser are kept only as this digest. */
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
export const newId = (prefix: string) => `${prefix}-${randomBytes(9).toString('base64url')}`

const HEADERS = { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' }

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } })
export const empty = (extra: Record<string, string> = {}) => new Response(null, { status: 204, headers: { 'cache-control': 'no-store', ...extra } })
export const failure = (code: ApiErrorCode) => json({ error: code }, STATUS[code] ?? 400)

const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`
export const sessionCookie = (value: string, maxAgeMs: number) => cookie(value, Math.floor(maxAgeMs / 1000))
export const clearedCookie = () => cookie('', 0)

export function readSessionCookie(request: Request): string | undefined {
  for (const part of request.headers.get('cookie')?.split(';') ?? []) {
    const [name, ...value] = part.trim().split('=')
    if (name === COOKIE) return value.join('=') || undefined
  }
  return undefined
}

/** Cross-site requests cannot set a custom header without permission, and browsers always send Origin on POST. */
export function fromConsole(request: Request, origin: string): boolean {
  const sent = request.headers.get('origin')
  if (request.headers.get('x-admin-request') !== '1') return false
  return request.method === 'GET' ? sent === null || sent === origin : sent === origin
}

/** A JSON object of at most 16 KB, or `invalid`. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new ApiError('invalid')
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  for (;;) {
    const next = await reader?.read()
    if (!next || next.done) break
    size += next.value.byteLength
    if (size > MAX_BODY) {
      await reader!.cancel()
      throw new ApiError('invalid')
    }
    chunks.push(next.value)
  }
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError('invalid')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('invalid')
  return body as Record<string, unknown>
}

export function text(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string') throw new ApiError('invalid')
  return value
}
