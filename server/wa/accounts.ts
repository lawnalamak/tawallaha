import { chatLink } from './market.js'
import { digits, minute } from './tasks.js'
import { token, validPartner, type Partner } from './network.js'
import type { Environment } from './worker.js'

export type Details = Pick<Partner, 'name' | 'service' | 'city'>
/** `listed`: the partner registry knows this account carries its email. */
export type Account = Details & { email: string; expires: number; listed?: boolean }
export type Entry = { email: string; details?: Details; chat: string; expires: number }
export const retention = 90 * 24 * 60 * minute
export const accessCommand = /^(?:دخول|تسجيل) شريك ([a-f0-9]{32})$/iu
export const privateCommand = /(?:دخول|تسجيل) شريك\s+[a-f0-9]{12}/iu
export const book = (env: Environment) =>
  env.CHATS.idFromName('access/' + env.WABA_ID + '/' + env.PHONE_ID)
const exchange = (env: Environment, body: object) =>
  env.CHATS.get(book(env)).fetch(
    new Request('https://chat.internal/access', { method: 'POST', body: JSON.stringify(body) }),
  )
type EntryPort = {
  get<T>(k: string): Promise<T | undefined>
  put<T>(k: string, v: T): Promise<void>
  setAlarm(t: number): Promise<void>
  deleteAll(): Promise<void>
}
type Operation = { create: Entry; ip: string } | { take: string; chat: string }
// Staging contains no account records. Delete the code before returning its contents.
export async function accessBook(db: EntryPort, op?: Operation) {
  const now = Date.now()
  const state = (await db.get<{
    entries: Record<string, Entry>
    limits: Record<string, { until: number; count: number }>
  }>('access')) ?? { entries: {}, limits: {} }
  const { entries, limits } = state
  for (const [k, e] of Object.entries(entries)) if (e.expires <= now) delete entries[k]
  for (const [k, l] of Object.entries(limits)) if (l.until <= now) delete limits[k]
  let result: unknown = null
  if (op && 'create' in op) {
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
  }
  const times = [
    ...Object.values(entries).map((v) => v.expires),
    ...Object.values(limits).map((v) => v.until),
  ]
  if (times.length) await Promise.all([db.put('access', state), db.setAlarm(Math.min(...times))])
  else await db.deleteAll()
  return Response.json(result)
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
function view(status: number, content: string) {
  return new Response(
    `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>حساب الشريك | تولاها</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f7ff;color:#10254a;font:16px/1.75 system-ui,Tahoma}main{background:white;max-width:490px;width:94%;margin:5vh auto;border:1px solid #dce7f9;border-radius:26px;padding:clamp(18px,5vw,32px);box-shadow:0 12px 45px #092d7209}b,a{color:#2055e0}h1{font-size:25px;margin:12px 0}p{color:#435678}label{display:block;margin:14px 0}input,button,.cta{padding:12px;border:1px solid #b9cbe4;border-radius:12px;width:100%;display:block;font:inherit}input[type=checkbox]{width:20px;height:20px;display:inline;vertical-align:middle;accent-color:#2055e0}button,.cta{cursor:pointer;background:#2055e0;color:#fff;font-weight:bold;text-align:center;text-decoration:none;margin:18px 0;border:none}.remove{background:#fff1f1;color:#99222b}.muted{background:#eef4ff;color:#2055e0}small{color:#526988}hr{border:0;border-top:1px solid #e1e9f5;margin:22px 0}summary{cursor:pointer}</style>
<main><b>تولاها · للشركاء</b>${content}<hr><a rel="noreferrer" href="/privacy">الخصوصية</a></main></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html;charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    },
  )
}
export const entryOrigins = ['https://tawallaha.com', 'https://tawallaha.lawnalamak.workers.dev']
export async function start(env: Environment, form: URLSearchParams, origin: string, ip: string) {
  const email = form.get('email')?.trim().toLowerCase()
  const phone = digits(form.get('phone') ?? '')
    .replace(/[ ()-]/g, '')
    .replace(/^\+|^00/, '')
    .replace(/^05(\d{8})$/, '9665$1')
  const mode = form.get('mode')
  const data = mode === 'join' ? details(form) : undefined
  const back = '<a href="' + origin + '/partners">العودة لصفحة الشركاء</a>'
  if (
    !email ||
    email.length > 120 ||
    !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) ||
    !/^[1-9]\d{7,14}$/.test(phone) ||
    phone === '966530999475' ||
    (mode !== 'login' && !(mode === 'join' && data && form.get('save') === 'yes'))
  )
    return view(
      400,
      '<h1>راجع البيانات</h1><p>أدخل بريدًا صحيحًا ورقم واتساب سعوديًا أو دوليًا. اكتب خدمة واحدة حتى أربع كلمات واسم مدينة حتى ثلاث كلمات.</p>' +
        back,
    )
  const chat = String(env.CHATS.idFromName(env.WABA_ID + '/' + env.PHONE_ID + '/' + phone))
  const res = await exchange(env, {
    create: { email, details: data, chat, expires: Date.now() + 10 * minute },
    ip,
  })
  if (!res.ok) return view(429, '<h1>حاول بعد دقائق</h1><p>بلغنا حد محاولات التحقق المؤقتة.</p>' + back)
  const code = (await res.json()) as string
  return view(
    200,
    `<h1>أكّد رقم واتساب النشاط</h1><p>افتح واتساب من الرقم المنتهي بـ <bdi>${phone.slice(-4)}</bdi> وأرسل الرسالة الجاهزة كما هي. راح يوصلك رابط خاص لإكمال ${data ? 'التسجيل' : 'الدخول'} في المحادثة نفسها.</p><a class="cta" rel="noreferrer" href="${chatLink((data ? 'تسجيل' : 'دخول') + ' شريك ' + code)}">متابعة في واتساب</a><small>الرمز صالح ١٠ دقائق لمرة واحدة. لا ترسله إذا ما بدأت العملية بنفسك. ما تم تفعيل استقبال الطلبات بعد.</small><p>${back}</p>`,
  )
}
export function dashboard(data: Details, active: boolean, saved: boolean) {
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
    `<h1>${saved ? 'حساب الشريك' : 'راجع بيانات نشاطك'}</h1><p>${active ? 'استقبال الطلبات مفعّل حاليًا.' : 'استقبال الطلبات متوقف حاليًا.'} يظهر للعميل اسم النشاط والخدمة والمدينة فقط.</p>
 <form method="post">${field('name', 'اسم النشاط')}${field('city', 'المدينة')}${field('service', 'الخدمة')}
 <label><input type="checkbox" name="agree" required value="yes"> أوافق على عرض البيانات واستقبال حتى ٥ دعوات على واتساب خلال ٦ ساعات ورسالة تفاوض لكل دعوة. أقدر أوقفها متى ما حبيت.</label>
 <label><input type="checkbox" name="contact" value="yes"> أتيح خيار مشاركة رقم النشاط إذا وافقت مرة ثانية في العرض.</label>
 <button name="action" value="activate">${saved ? 'حفظ وتفعيل' : 'تأكيد التسجيل وتفعيل'} استقبال الطلبات</button></form>
 ${active ? '<form method="post"><button class="muted" name="action" value="pause">إيقاف استقبال الطلبات</button></form>' : ''}
 ${saved ? '<details><summary>حذف حساب الشريك</summary><form method="post"><label><input required name="confirm" type="checkbox" value="yes"> أوافق على حذف الملف وإيقاف الدعوات. تبقى العروض المرسلة حتى انتهاء طلباتها.</label><button class="remove" name="action" value="delete">حذف نهائي</button></form></details>' : ''}
 <small>هذا الرابط خاص ومؤقت. لا تشاركه. يتم حذف الحساب بعد ٩٠ يومًا من آخر حفظ.</small>`,
  )
}
export const receipt = (message: string) =>
  view(200, '<h1>' + message + '</h1><p>يمكنك العودة الآن إلى محادثة تولاها.</p>')
