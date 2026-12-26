import type { Environment } from './worker.js'
import { digits, type Collection } from './tasks.js'
import { addOffer } from './quotes.js'
import type { Invitation } from './network.js'

export interface VoiceConfig {
  VOICE_MODE?: string
  VOICE_RECIPIENTS?: string
  VAPI_PRIVATE_KEY?: string
  VAPI_ASSISTANT_ID?: string
  VAPI_PHONE_NUMBER_ID?: string
  VAPI_OUTPUT_ID?: string
}
export type CallState = {
  ticket: string
  until: number
  id?: string
  poll?: number
  status: 'pending' | 'done' | 'unconfirmed'
}
export const available = (env: VoiceConfig) =>
  !!(
    env.VOICE_MODE === 'pilot' &&
    env.VOICE_RECIPIENTS?.trim() &&
    env.VAPI_PRIVATE_KEY?.trim() &&
    env.VAPI_ASSISTANT_ID &&
    env.VAPI_PHONE_NUMBER_ID &&
    env.VAPI_OUTPUT_ID
  )
export const permitted = (env: VoiceConfig, n: string) =>
  available(env) &&
  /^[1-9]\d{7,14}$/.test(n) &&
  env
    .VOICE_RECIPIENTS!.split(',')
    .map((x) => x.trim())
    .includes(n)
export const consent =
  /^(اتصل بي|اتصلوا بي|call me|ألغ الاتصال|الغ الاتصال|cancel call)\s+([0-9a-f]{8})$/iu
export function select(text: string) {
  const m = digits(text).match(
    /^(?:أكد الاتصال رقم |confirm call |اتصل(?: لي)? (?:على |ب)?(?:المحل |الجهة |رقم )?|call )(الأول|الاول|الثاني|الثالث|[1-9]|first|second|third)[.! ]*$/iu,
  )
  if (!m) return
  return (
    Number(m[1]) ||
    (['الأول', 'الاول', 'first'].includes(m[1].toLowerCase())
      ? 1
      : ['الثاني', 'second'].includes(m[1].toLowerCase())
        ? 2
        : 3)
  )
}
export const disabled = 'الاتصال الصوتي غير مفعّل حاليًا. تقدر تطلب السعر برسالة واتساب.'
const api = 'https://api.vapi.ai/call'
const headers = (env: VoiceConfig) => ({
  Authorization: 'Bearer ' + env.VAPI_PRIVATE_KEY,
  'Content-Type': 'application/json',
})
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(v)

// Only the provider's chat may supply its own number. Never retry a POST after an uncertain response.
export async function dial(env: VoiceConfig, n: string, summary: string, request: typeof fetch = fetch) {
  if (!permitted(env, n)) return
  const res = await request(api, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(9000),
    headers: headers(env),
    body: JSON.stringify({
      phoneNumberId: env.VAPI_PHONE_NUMBER_ID,
      assistantId: env.VAPI_ASSISTANT_ID,
      customer: { number: '+' + n },
      assistantOverrides: {
        variableValues: { requestSummary: summary },
        firstMessage:
          'السلام عليكم، أنا المساعد الآلي من تولاها. طلبت اتصال بخصوص عرض سعر. هل يناسبك نكمل؟',
        maxDurationSeconds: 120,
      },
    }),
  })
  if (!res.ok) return
  const row = (await res.json()) as { id?: unknown }
  return validId(row.id) ? row.id : undefined
}
export async function requestCall(env: Environment, owner: string, i: Invitation, summary: string) {
  const res = await env.CHATS.get(env.CHATS.idFromString(i.provider)).fetch(
    new Request('https://chat.internal/dial', {
      method: 'POST',
      body: JSON.stringify({ owner, providerKey: i.key, ticket: i.id, summary }),
    }),
  )
  if (!res.ok) return
  const id = await res.text()
  return validId(id) ? id : undefined
}
export type CallResult = 'waiting' | 'failed' | Record<string, string>
export async function readCall(
  env: VoiceConfig,
  id: string,
  request: typeof fetch = fetch,
): Promise<CallResult> {
  if (!available(env) || !validId(id)) return 'failed'
  const res = await request(api + '/' + id, {
    headers: headers(env),
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) return 'waiting'
  const call = (await res.json()) as {
    id: string
    assistantId: string
    status: string
    artifact?: { structuredOutputs?: Record<string, { result?: Record<string, unknown> }> }
  }
  if (call.id !== id || call.assistantId !== env.VAPI_ASSISTANT_ID) return 'failed'
  if (call.status !== 'ended') return 'waiting'
  const result = call.artifact?.structuredOutputs?.[env.VAPI_OUTPUT_ID!]?.result
  if (!result) return 'waiting'
  if (
    result.confirmed !== true ||
    typeof result.price !== 'number' ||
    typeof result.currency !== 'string' ||
    typeof result.kind !== 'string' ||
    typeof result.slot !== 'string'
  )
    return 'failed'
  return { price: String(result.price), currency: result.currency, kind: result.kind, slot: result.slot }
}
export function resolve(c: Collection, result: CallResult, now: number) {
  const call = c.call
  if (!call || call.status !== 'pending') return
  const i = c.invites?.find((x) => x.id === call.ticket)
  if (result === 'waiting' && now + 15000 < call.until) {
    call.poll = now + 15000
    return
  }
  delete call.poll
  delete call.id
  call.status = 'unconfirmed'
  if (c.appointment || !i || c.offers.some((o) => o.nonce === i.id)) return
  if (
    typeof result !== 'string' &&
    addOffer(c, new URLSearchParams({ ...result, nonce: i.id, name: i.name, agree: 'yes' }), now) === 201
  ) {
    call.status = 'done'
    c.update = 'وصل تقدير صوتي من ' + i.name + '، راجع التفاصيل قبل الاتفاق.'
  } else c.update = 'ما حصلت على عرض صوتي مؤكد من ' + i.name + '، ما كررت الاتصال.'
  c.notifyAt = now
}
