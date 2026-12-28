/**
 * ربط تطبيق الأفراد عبر مسار التحقق الموقع فقط.
 * رسالة فيها رمز ربط لا تدخل المحادثة ولا النموذج ولا السجلات في أي حال. إن تعذر تأكيدها
 * يصل المرسل تنبيه بلا رمز ولا ادعاء، ولا يتعطل غيرها.
 */
import { sendText, type Incoming } from './transport.js'

export type PersonalLinkEnv = {
  PERSONAL_LINK_URL?: string
  WA_LINK_SECRET?: string
  PHONE_ID: string
  WA_ACCESS_TOKEN: string
  GRAPH_VERSION: string
}

const VERIFY_URL = 'https://tawallaha.com/api/personal/internal/whatsapp/verify'
// Only forward the link or a supported positive confirmation. No other chat content is needed.
const linkCommand = /^(?:(?:نعم|ايوه|أيوه|تأكيد|yes|ہاں|हाँ|হ্যাঁ)\s+)?TW-[A-Z2-9]{8}$/iu
const WARNING =
  'تعذر تأكيد الربط الآن. افتح تطبيق تولاها، وإن لم يظهر الربط فاطلب رمزًا جديدًا بعد قليل.\nWe could not confirm linking. Check the app; if it is not linked, request a new code shortly.'
/** رسائل نبهنا أصحابها، فلا تكرر إعادة التسليم التنبيه (ما دامت النسخة العاملة حية). */
const warned = new Set<string>()

export const isPersonalLink = (item: Incoming) => /TW-[A-Z2-9]{8}/i.test(item.text)

/** رد خادم التطبيق، أو null لرسالة عولجت قبلًا. يرمي إن لم يتأكد شيء. */
async function verify(env: PersonalLinkEnv, item: Incoming, request: typeof fetch) {
  if (
    item.type !== 'text' ||
    !linkCommand.test(item.text.trim()) ||
    env.PERSONAL_LINK_URL !== VERIFY_URL ||
    !env.WA_LINK_SECRET?.trim()
  )
    throw new Error('unavailable')
  const body = JSON.stringify({
    from: item.from,
    text: item.text.trim(),
    at: item.timestamp * 1000,
  })
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.WA_LINK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))
  const signature = 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('')
  const response = await request(VERIFY_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-tawallaha-signature': signature,
    },
    body,
    // لا يتبع تحويلًا: الرمز لا يذهب لغير العنوان المضبوط.
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  })
  if (response.status !== 200) throw new Error('rejected')
  const result = (await response.json()) as {
    handled?: unknown
    reply?: unknown
    duplicate?: unknown
  } | null
  if (result?.handled === true && result.duplicate === true) return null
  if (result?.handled !== true || typeof result.reply !== 'string' || !result.reply.trim())
    throw new Error('unconfirmed')
  if (result.reply.length > 4096) throw new Error('invalid_reply')
  return result.reply
}

/** لا ترمي. */
export async function personalLink(env: PersonalLinkEnv, item: Incoming, request: typeof fetch = fetch) {
  let reply: string | null
  try {
    reply = await verify(env, item, request)
  } catch {
    // لا يسجل الخطأ نفسه: قد يحمل نص الرد أو الرسالة.
    console.warn('wa_personal_link_unconfirmed')
    if (warned.has(item.id)) return
    if (warned.size >= 500) warned.clear()
    warned.add(item.id)
    reply = WARNING
  }
  if (reply === null) return
  try {
    const cfg = {
      phoneId: env.PHONE_ID,
      token: env.WA_ACCESS_TOKEN,
      version: env.GRAPH_VERSION,
    }
    await sendText(cfg, item.from, reply, request)
  } catch {
    console.warn('wa_personal_link_reply_failed')
  }
}
