/**
 * ربط رقم الجوال برسالة واتساب. التطبيق يطلب رمزًا، والعميل يرسله من الرقم نفسه ثم يؤكد،
 * وخادم واتساب يمرر الرسالة هنا موقّعة. لا تُفتح الجلسة إلا للجهاز الذي طلب الرمز.
 * لا يتاح شيء من هذا قبل ضبط WA_LINK_SECRET وWA_NUMBER.
 */
import { z } from 'zod'
import { ask, fail, json, random, same, sha256, type Env } from './env.js'

const TTL = 10 * 60_000
const SKEW = 5 * 60_000
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const LINK_COOKIE = 'tw_l'

export const linkSchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
})
const inboundSchema = z.object({
  from: z.string().regex(/^\+?[1-9]\d{7,14}$/),
  text: z.string().max(4096),
  at: z.number().int(),
})

type Pending = {
  linkId: string
  code: string
  phone: string
  device: string
  expires: number
  state: 'pending' | 'verified' | 'used'
}

export const linkEnabled = (env: Env) =>
  Boolean(env.WA_LINK_SECRET?.trim() && /^\d{8,15}$/.test(env.WA_NUMBER ?? ''))

const hashed = async (value: string) => (await sha256(value)).slice(0, 32)
const read = (env: Env, key: string) =>
  ask<{ value: Pending | null }>(env.GATES, key, 'record.get').then((r) => r.value)
const write = (env: Env, pending: Pending) =>
  ask(env.GATES, 'link:' + pending.code, 'record.put', {
    value: pending,
    ttl: Math.max(1000, pending.expires - Date.now()),
  })
const take = async (env: Env, key: string, max: number) =>
  (await ask<{ ok: boolean }>(env.GATES, key, 'take', { max, window: 3_600_000 })).ok

export async function startLink(env: Env, phone: string, visitor: string) {
  if (!(await take(env, 'link-ip:' + visitor, 15))) return fail(429, 'throttled')
  if (!(await take(env, 'link-phone:' + (await hashed('phone:' + phone)), 5)))
    return fail(429, 'throttled')
  const code =
    'TW-' + [...crypto.getRandomValues(new Uint8Array(8))].map((n) => ALPHABET[n % 32]).join('')
  const linkId = random(18)
  const device = random()
  const expires = Date.now() + TTL
  await write(env, { linkId, code, phone, device: await sha256(device), expires, state: 'pending' })
  await ask(env.GATES, 'link-id:' + linkId, 'record.put', { value: code, ttl: TTL })
  return {
    device,
    body: {
      linkId,
      code,
      waUrl: `https://wa.me/${env.WA_NUMBER}?text=${code}`,
      expiresAt: new Date(expires).toISOString(),
    },
  }
}

/** حالة الربط للجهاز الذي طلبه فقط. يعيد رقم الجوال مرة واحدة بعد التأكيد. */
export async function checkLink(env: Env, linkId: string, device: string) {
  if (!/^[\w-]{10,40}$/.test(linkId) || !device) return { state: 'expired' as const }
  const code = await ask<{ value: string | null }>(env.GATES, 'link-id:' + linkId, 'record.get')
  const pending = code.value ? await read(env, 'link:' + code.value) : null
  if (!pending || pending.state === 'used' || !same(pending.device, await sha256(device)))
    return { state: 'expired' as const }
  if (pending.state === 'pending') return { state: 'pending' as const }
  await write(env, { ...pending, state: 'used' })
  return { state: 'verified' as const, phone: pending.phone }
}

async function signed(secret: string, raw: string, header: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
  return same(header, 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join(''))
}

const answer = (reply: string) => json({ handled: true, reply })
const confirm = /(^|\s)(نعم|ايوه|أيوه|تأكيد|yes|ہاں|हाँ|হ্যাঁ)(\s|$)/iu

/** رسالة واردة يمررها خادم واتساب. `handled: false` تعني: تعامل معها كالمعتاد. */
export async function inbound(env: Env, request: Request) {
  if (!linkEnabled(env)) return fail(404, 'unknown')
  const raw = await request.text()
  if (raw.length > 8192) return fail(413, 'too_large')
  if (!(await signed(env.WA_LINK_SECRET!, raw, request.headers.get('x-tawallaha-signature') ?? '')))
    return fail(403, 'signature')
  let message
  try {
    message = inboundSchema.parse(JSON.parse(raw))
  } catch {
    return fail(400, 'invalid')
  }
  if (Math.abs(Date.now() - message.at) > SKEW) return fail(403, 'stale')
  const code = /TW-[A-Z2-9]{8}/i.exec(message.text)?.[0].toUpperCase()
  if (!code) return json({ handled: false })
  // Meta قد تعيد تسليم الرسالة نفسها: لا تعالج ولا يرد عليها مرتين.
  if (!(await take(env, 'link-msg:' + (await hashed(raw)), 1)))
    return json({ handled: true, duplicate: true })

  const pending = await read(env, 'link:' + code)
  if (!pending || pending.state !== 'pending')
    return answer('الرمز انتهى أو استُخدم. اطلب رمزًا جديدًا من التطبيق.\nThis code has expired.')
  if (pending.phone !== '+' + message.from.replace('+', ''))
    return answer('هذا الرمز طُلب لرقم آخر، فلم يتم الربط.\nThis code was requested for another number.')
  if (!confirm.test(message.text))
    return answer(
      `طلب جهاز ربط رقمك بتطبيق تولاها، وسيطّلع على محادثاتك فيه. إن كنت أنت فأرسل:\nنعم ${code}\nوإن لم تطلبه فتجاهل الرسالة.\n\nA device asked to link this number to the Tawallaha app. To allow it send: YES ${code}`,
    )
  await write(env, { ...pending, state: 'verified' })
  return answer('تم الربط. ارجع للتطبيق.\nLinked. Go back to the app.')
}
