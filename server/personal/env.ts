/** أنواع البيئة وأدوات صغيرة مشتركة بين ملفات خادم تطبيق الأفراد. */
export interface Namespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}
export interface Env {
  PARTNERS?: { fetch(request: Request): Promise<Response> }
  ACCOUNTS: Namespace
  GATES: Namespace
  ASSETS: { fetch(request: Request): Promise<Response> }
  /** أسرار: تُضبط بـ`wrangler secret put` ولا تُكتب في المستودع. */
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  ENABLE_SEARCH?: string
  REVIEW_EMAIL?: string
  REVIEW_CODE?: string
  REPORT_EMAIL?: string
  /** حد رسائل كل حساب في الساعة. الافتراضي ٦٠. */
  MESSAGES_PER_HOUR?: string
  /** سر مشترك مع خادم واتساب لتأكيد ربط الرقم، ورقم تولاها على واتساب. */
  WA_LINK_SECRET?: string
  WA_NUMBER?: string
  /** سر مشترك مع شبكة المزودين. بدونه لا يُعرض على المستخدم أي تواصل. */
  PROVIDER_SECRET?: string
  /** بصمات SHA-256 لشهادة توقيع Play، مفصولة بفاصلة. قيمة عامة. */
  PLAY_CERT_SHA256?: string
}
export interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  delete(key: string | string[]): Promise<unknown>
  deleteAll(): Promise<void>
  list<T>(options: {
    prefix: string
    reverse?: boolean
    limit?: number
    end?: string
  }): Promise<Map<string, T>>
  getAlarm(): Promise<number | null>
  setAlarm(time: number): Promise<void>
  deleteAlarm(): Promise<void>
}
export type DoState = {
  waitUntil?(job: Promise<unknown>): void
  storage: Storage
  blockConcurrencyWhile<T>(task: () => Promise<T>): Promise<T>
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status)
export const empty = (headers: Record<string, string> = {}) =>
  new Response(null, { status: 204, headers: { 'cache-control': 'no-store', ...headers } })

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
export const random = (bytes = 32) => base64url(crypto.getRandomValues(new Uint8Array(bytes)))
export const sha256 = async (value: string) =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))))

/** مقارنة لا يكشف زمنها موضع الاختلاف. */
export function same(a: string, b: string) {
  let difference = a.length ^ b.length
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1))
  return difference === 0
}

/** استدعاء داخلي لـDurable Object. */
export async function ask<T>(ns: Namespace, name: string, op: string, body: unknown = {}) {
  const response = await ns
    .get(ns.idFromName(name))
    .fetch(new Request('https://do/' + op, { method: 'POST', body: JSON.stringify(body) }))
  return (await response.json()) as T
}
