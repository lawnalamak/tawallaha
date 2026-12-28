import { chatLink } from './market.js'
import { digits, minute } from './tasks.js'
import { outreachNote, token, validPartner, type Partner } from './network.js'
import type { Environment } from './worker.js'

export type Details = Pick<Partner, 'name' | 'service' | 'city'>
export type Account = Details & { email?: string; type?: string; expires: number }
/** A registration typed with a code, in the portal. */
export type Registration = Details & { type: string }
/** What the web form asked for. An email is optional and never proves who someone is. */
export type Form = { email?: string; details?: Details }
/** A code sent in a template, waiting for the browser that asked. Only its digest is kept. */
export type Pending = {
  chat: string
  phone: string
  digest: string
  expires: number
  form?: Form
  tries?: number
  /** The challenge the portal names; a new code for the same browser keeps it. */
  id: string
  /** Until then, asking again sends nothing. */
  resendAt: number
  /** WhatsApp took the message. Without it, nobody is told the code was sent. */
  accepted?: boolean
}
/** A sign-in waiting for its WhatsApp message: from the web form, or from the portal's browser. */
export type Entry = { chat: string; expires: number } & (
  (Form & { portal?: undefined }) | { portal: string }
)
/** A verified phone, waiting to be claimed once by the browser that asked. */
export type Proof = {
  state: string
  phone: string
  account?: Details & { type?: string; receiving: boolean; consentedAt: string | null }
  expires: number
}
export const sha256 = async (v: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
export const retention = 90 * 24 * 60 * minute
export const accessCommand = /^(?:دخول|تسجيل) شريك ([a-f0-9]{32})$/iu
export const privateCommand = /(?:دخول|تسجيل) شريك\s+[a-f0-9]{12}/iu
export const book = (env: Environment) =>
  env.CHATS.idFromName('access/' + env.WABA_ID + '/' + env.PHONE_ID)
export const exchange = (env: Environment, body: object) =>
  env.CHATS.get(book(env)).fetch(
    new Request('https://chat.internal/access', { method: 'POST', body: JSON.stringify(body) }),
  )
type EntryPort = {
  get<T>(k: string): Promise<T | undefined>
  put<T>(k: string, v: T): Promise<void>
  setAlarm(t: number): Promise<void>
  deleteAll(): Promise<void>
}
type Operation =
  | { create: Entry; ip: string }
  | { take: string; chat: string }
  | { prove: string; proof: Proof }
  | { redeem: string; state: string }
  | { issue: Pending; state: string; source: string; replace?: string }
  | { accept: string; digest: string }
  | { check: string; digest: string; id?: string }
  | { drop: string; digest: string }
  | { peek: string }
  | { reservePhoneNonce: string; until: number }
/** Sends allowed: to one number, from one source, and in all, so that a script cannot run up cost. */
const HOUR = 60 * minute
const sends = (chat: string, source: string): [key: string, window: number, most: number][] => [
  ['otp-wait/' + chat, minute, 1],
  ['otp-phone/' + chat, HOUR, 5],
  ['otp-source/' + source, HOUR, 10],
  ['otp-all', HOUR, 60],
]
/** Wrong entries before a code is dead. */
const MAX_TRIES = 5
// Staging contains no account records. Delete the code before returning its contents.
export async function accessBook(db: EntryPort, op?: Operation) {
  const now = Date.now()
  const state = (await db.get<{
    entries: Record<string, Entry>
    limits: Record<string, { until: number; count: number }>
    proofs?: Record<string, Proof>
    codes?: Record<string, Pending>
    phoneNonces?: Record<string, number>
  }>('access')) ?? { entries: {}, limits: {} }
  const { entries, limits } = state
  const proofs = (state.proofs ??= {})
  const codes = (state.codes ??= {})
  const nonces = (state.phoneNonces ??= {})
  for (const [k, until] of Object.entries(nonces)) if (until <= now) delete nonces[k]
  for (const [k, c] of Object.entries(codes)) if (c.expires <= now) delete codes[k]
  for (const [k, p] of Object.entries(proofs)) if (p.expires <= now) delete proofs[k]
  for (const [k, e] of Object.entries(entries)) if (e.expires <= now) delete entries[k]
  for (const [k, l] of Object.entries(limits)) if (l.until <= now) delete limits[k]
  let result: unknown = null
  if (op && 'reservePhoneNonce' in op) {
    if (nonces[op.reservePhoneNonce] || Object.keys(nonces).length >= 500 || op.until <= now)
      return new Response(null, { status: 409 })
    nonces[op.reservePhoneNonce] = op.until
  } else if (op && 'create' in op) {
    const key = 'ip/' + op.ip
    const rate = limits[key] ?? { until: now + 10 * minute, count: 0 }
    if (rate.count >= 20 || Object.keys(entries).length >= 250 || Object.keys(limits).length >= 500)
      return new Response(null, { status: 429 })
    rate.count++
    limits[key] = rate
    const id = token()
    entries[id] = op.create
    result = id
  } else if (op && 'take' in op) {
    const e = entries[op.take]
    if (!e || e.chat !== op.chat) return Response.json(null)
    result = e
    delete entries[op.take]
  } else if (op && 'prove' in op) {
    if (Object.keys(proofs).length >= 250) return new Response(null, { status: 429 })
    proofs[op.prove] = op.proof
  } else if (op && 'redeem' in op) {
    const p = proofs[op.redeem]
    if (!p) return Response.json(null)
    // Another browser's attempt leaves the proof for the one it belongs to.
    if (p.state !== op.state) return Response.json({ error: 'other_browser' })
    // The shape the portal's verified-phone door takes.
    result = {
      phone: p.phone,
      account: p.account,
      proof: { id: op.redeem, state: p.state, expiresAt: p.expires },
    }
    delete proofs[op.redeem]
  } else if (op && 'issue' in op) {
    const last = codes[op.state]
    const held = last?.chat === op.issue.chat ? last : undefined
    const refuse = (error: string) => Response.json({ error }, { status: 429 })
    if (held && held.resendAt > now) {
      // The same request again: the same challenge, and no second message.
      if (op.replace === held.id || !held.accepted) return refuse('resend_wait')
      const { id, expires, resendAt } = held
      return Response.json({ held: { id, expires, resendAt } })
    }
    const counted = sends(op.issue.chat, op.source)
    const full = counted.find(([key, , most]) => (limits[key]?.count ?? 0) >= most)?.[0]
    if (full)
      return refuse(
        full.startsWith('otp-wait/')
          ? 'resend_wait'
          : full === 'otp-all'
            ? 'rate_limited'
            : 'send_limit',
      )
    if (Object.keys(codes).length >= 250 || Object.keys(limits).length >= 500)
      return refuse('rate_limited')
    for (const [key, window] of counted) {
      const rate = (limits[key] ??= { until: now + window, count: 0 })
      rate.count++
    }
    // Keyed by the browser, so one browser's request never cancels another's.
    codes[op.state] = { ...op.issue, id: held?.id ?? op.issue.id }
    result = { id: codes[op.state].id }
  } else if (op && 'accept' in op) {
    const c = codes[op.accept]
    if (c?.digest === op.digest) c.accepted = true
  } else if (op && 'check' in op) {
    const c = codes[op.check]
    if (!c || (op.id && c.id !== op.id))
      result = {
        error: op.id && Object.values(codes).some((o) => o.id === op.id) ? 'other_browser' : 'expired',
      }
    // Kept until it expires, so the answer stays the same however often it is tried.
    else if ((c.tries ?? 0) >= MAX_TRIES) result = { error: 'too_many_attempts' }
    else if (c.digest !== op.digest) {
      c.tries = (c.tries ?? 0) + 1
      result = { error: 'wrong_code' }
    } else {
      result = c
      delete codes[op.check]
    }
  } else if (op && 'drop' in op) {
    if (codes[op.drop]?.digest === op.digest) delete codes[op.drop]
  } else if (op && 'peek' in op) {
    const c = codes[op.peek]
    result = c ? { id: c.id, phone: c.phone, form: c.form } : null
  }
  const times = [
    ...Object.values(nonces),
    ...Object.values(codes).map((v) => v.expires),
    ...Object.values(entries).map((v) => v.expires),
    ...Object.values(limits).map((v) => v.until),
    ...Object.values(proofs).map((v) => v.expires),
  ]
  if (times.length) await Promise.all([db.put('access', state), db.setAlarm(Math.min(...times))])
  else await db.deleteAll()
  return Response.json(result)
}
/** Keeps a sign-in until its message arrives; nothing when this source has tried too often. */
export async function stage(env: Environment, entry: Entry, ip: string) {
  const res = await exchange(env, { create: entry, ip })
  return res.ok ? ((await res.json()) as string) : undefined
}
/** Returns the secret for the link; only its digest is kept. */
export async function prove(env: Environment, proof: Proof) {
  const secret = token() + token()
  const res = await exchange(env, { prove: await sha256(secret), proof })
  return res.ok ? secret : undefined
}
export async function redeem(env: Environment, secret: string, state: string) {
  const res = await exchange(env, { redeem: await sha256(secret), state })
  if (!res.ok) throw Error('No access')
  return (await res.json()) as
    | (Pick<Proof, 'phone' | 'account'> & { proof: { id: string; state: string; expiresAt: number } })
    | { error: 'other_browser' }
    | null
}
/** What a browser's waiting code was asked for, so another can go to the same number. */
export async function peek(env: Environment, state: string) {
  const res = await exchange(env, { peek: state })
  if (!res.ok) throw Error('No access')
  return (await res.json()) as Pick<Pending, 'id' | 'phone' | 'form'> | null
}
export async function claim(env: Environment, id: string, chat: string) {
  const res = await exchange(env, { take: id, chat })
  if (!res.ok) throw Error('No access')
  return (await res.json()) as Entry | null
}
export function details(form: URLSearchParams): Details | undefined {
  const validated = validPartner(new URLSearchParams({ ...Object.fromEntries(form), agree: 'yes' }), 0)
  if (!validated) return
  const { name, city, service } = validated
  return { name, city, service }
}
export const escaped = (v: string) =>
  v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export function view(status: number, content: string, referrer = 'no-referrer') {
  return new Response(
    `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>حساب الشريك | تولاها</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f7ff;color:#10254a;font:16px/1.75 system-ui,Tahoma}main{background:white;max-width:490px;width:94%;margin:5vh auto;border:1px solid #dce7f9;border-radius:26px;padding:clamp(18px,5vw,32px);box-shadow:0 12px 45px #092d7209}b,a{color:#2055e0}h1{font-size:25px;margin:12px 0}p{color:#435678}label{display:block;margin:14px 0}input,button,.cta{padding:12px;border:1px solid #b9cbe4;border-radius:12px;width:100%;display:block;font:inherit}input[type=checkbox]{width:20px;height:20px;display:inline;vertical-align:middle;accent-color:#2055e0}button,.cta{cursor:pointer;background:#2055e0;color:#fff;font-weight:bold;text-align:center;text-decoration:none;margin:18px 0;border:none}.remove{background:#fff1f1;color:#99222b}.muted{background:#eef4ff;color:#2055e0}small{color:#526988}hr{border:0;border-top:1px solid #e1e9f5;margin:22px 0}summary{cursor:pointer}</style>
<main><b>تولاها · للشركاء</b>${content}<hr><a rel="noreferrer" href="/privacy">الخصوصية</a></main></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html;charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': referrer,
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    },
  )
}
export const entryOrigins = ['https://tawallaha.com', 'https://tawallaha.lawnalamak.workers.dev']
export const goBack = (origin: string) => '<a href="' + origin + '/partners">العودة لصفحة الشركاء</a>'
/**
 * The way back to the partner portal, offered on our own account pages: one fixed address, which
 * nothing in a request names. It carries no session or code, so the portal still signs them in.
 */
export const portalReturn = (env: Environment, saved = true) =>
  env.PARTNER_PORTAL_RETURN === 'on'
    ? '<p><a rel="noreferrer" href="' +
      entryOrigins[0] +
      '/partners/portal/#/login">العودة لبوابة الشركاء</a></p><p><small>العودة لا تسجّل دخولك، ولا ينتقل معك شيء من هنا. ادخل من البوابة نفسها.' +
      (saved ? '' : ' ما حُفظ تسجيلك بعد، ولا يُحفظ إلا إذا أكدته هنا.') +
      '</small></p>'
    : ''
export const chatOf = (env: Environment, phone: string) =>
  String(env.CHATS.idFromName(env.WABA_ID + '/' + env.PHONE_ID + '/' + phone))
/** The web form's first step; nothing when a field is wrong. */
export function request(form: URLSearchParams): (Form & { phone: string }) | undefined {
  const email = form.get('email')?.trim().toLowerCase() || undefined
  const phone = digits(form.get('phone') ?? '')
    .replace(/[ ()-]/g, '')
    .replace(/^\+|^00/, '')
    .replace(/^05(\d{8})$/, '9665$1')
  const mode = form.get('mode')
  const data = mode === 'join' ? details(form) : undefined
  if (
    (email && (email.length > 120 || !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email))) ||
    !/^[1-9]\d{7,14}$/.test(phone) ||
    phone === '966530999475' ||
    (mode !== 'login' && !(mode === 'join' && data && form.get('save') === 'yes'))
  )
    return
  return { email, details: data, phone }
}
export const rejected = (origin: string) =>
  view(
    400,
    '<h1>راجع البيانات</h1><p>أدخل رقم واتساب سعوديًا أو دوليًا، والبريد اختياري لكن لازم يكون صحيحًا إذا كتبته. اكتب خدمة واحدة حتى أربع كلمات واسم مدينة حتى ثلاث كلمات.</p>' +
      goBack(origin),
  )
export const limited = (origin: string) =>
  view(429, '<h1>حاول بعد دقائق</h1><p>بلغنا حد محاولات التحقق المؤقتة.</p>' + goBack(origin))
export async function start(env: Environment, form: URLSearchParams, origin: string, ip: string) {
  const asked = request(form)
  if (!asked) return rejected(origin)
  const { email, details: data, phone } = asked
  const chat = chatOf(env, phone)
  const code = await stage(env, { email, details: data, chat, expires: Date.now() + 10 * minute }, ip)
  if (!code) return limited(origin)
  // The box asked for a code and none goes while codes are closed: say so, so that nobody waits.
  const noCode =
    form.get('code_consent') === 'yes' ? '<p>ما أرسلنا لك رمزًا. أكّد رقمك برسالة منك.</p>' : ''
  return view(
    200,
    `<h1>أكّد رقم واتساب النشاط</h1><p>افتح واتساب من الرقم المنتهي بـ <bdi>${phone.slice(-4)}</bdi> وأرسل الرسالة الجاهزة كما هي. راح يوصلك رابط خاص لإكمال ${data ? 'التسجيل' : 'الدخول'} في المحادثة نفسها.</p>${noCode}<a class="cta" rel="noreferrer" href="${chatLink((data ? 'تسجيل' : 'دخول') + ' شريك ' + code)}">متابعة في واتساب</a><small>الرمز صالح ١٠ دقائق لمرة واحدة. لا ترسله إذا ما بدأت العملية بنفسك. ما تم تفعيل استقبال الطلبات بعد.</small><p>${goBack(origin)}</p>`,
  )
}
export function dashboard(data: Details, active: boolean, saved: boolean, outreach = true, back = '') {
  const field = (k: keyof Details, label: string) =>
    '<label>' +
    label +
    '<input name="' +
    k +
    '" maxlength="32" value="' +
    escaped(data[k]) +
    '" required></label>'
  return view(
    200,
    `<h1>${saved ? 'حساب الشريك' : 'راجع بيانات نشاطك'}</h1><p>${active ? 'استقبال الطلبات مفعّل حاليًا.' : 'استقبال الطلبات متوقف حاليًا.'} يظهر للعميل اسم النشاط والخدمة والمدينة فقط.</p>${outreach ? '' : outreachNote}
 <form method="post">${field('name', 'اسم النشاط')}${field('city', 'المدينة')}${field('service', 'الخدمة')}
 <label><input type="checkbox" name="agree" required value="yes"> أوافق على عرض البيانات واستقبال حتى ٥ دعوات على واتساب خلال ٦ ساعات ورسالة تفاوض لكل دعوة. أقدر أوقفها متى ما حبيت.</label>
 <label><input type="checkbox" name="contact" value="yes"> أتيح خيار مشاركة رقم النشاط إذا وافقت مرة ثانية في العرض.</label>
 <button name="action" value="activate">${saved ? 'حفظ وتفعيل' : 'تأكيد التسجيل وتفعيل'} استقبال الطلبات</button></form>
 ${active ? '<form method="post"><button class="muted" name="action" value="pause">إيقاف استقبال الطلبات</button></form>' : ''}
 ${saved ? '<details><summary>حذف حساب الشريك</summary><form method="post"><label><input required name="confirm" type="checkbox" value="yes"> أوافق على حذف الملف وإيقاف الدعوات. تبقى العروض المرسلة حتى انتهاء طلباتها.</label><button class="remove" name="action" value="delete">حذف نهائي</button></form></details>' : ''}
 <small>هذا الرابط خاص ومؤقت. لا تشاركه. يتم حذف الحساب بعد ٩٠ يومًا من آخر حفظ.</small>${back}`,
    // Its forms post back here, and the worker refuses a post that names no origin.
    'same-origin',
  )
}
export const receipt = (message: string, back = '') =>
  view(200, '<h1>' + message + '</h1><p>يمكنك العودة الآن إلى محادثة تولاها.</p>' + back)
