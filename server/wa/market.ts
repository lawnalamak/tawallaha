import { digits, type Collection, type Tasks } from './tasks.js'

export const number = '966530999475'
export const chatLink = (text: string, to = number) =>
  'https://wa.me/' + to + '?text=' + encodeURIComponent(text)

export function partners(method: string) {
  if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 })
  const body = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>شركاء تولاها | استقبل طلبات على واتساب</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f4f8ff;color:#102c59;font:17px/1.8 system-ui,Tahoma}main{margin:4vh auto;padding:clamp(20px,5vw,42px);width:min(94%,580px);background:white;border-radius:26px;border:1px solid #deebff}b,a{color:#134cd7}h1{font-size:clamp(26px,5vw,36px);line-height:1.4;margin:.65em 0}aside{background:#edf4ff;padding:18px;border-radius:16px}aside p{margin:0 0 10px}aside span{display:block;width:fit-content;background:white;border-radius:12px;padding:8px 14px;margin-right:auto}a.start{display:block;text-align:center;background:#134cd7;color:white;text-decoration:none;padding:14px;border-radius:16px;font-weight:bold;margin:22px 0 12px}small{color:#4a6282;display:block}</style>
<main><b>تولاها · للشركاء</b><h1>خلّ طلبات مدينتك توصلك على واتساب</h1>
<p>عندك محل، شركة أو تشتغل لحسابك؟ عرّفنا بخدمتك ومدينتك من رقم نشاطك. إذا اختارك عميل، توصلك دعوة خاصة.</p>
<aside><b>مثال على الرد</b><p>اكتب «متاح» لمراجعة الطلب، ثم أرسل السعر والوقت مع رمز الدعوة.</p><span>عرض a1b2c3d4 | ١٢٠ ريال | بعد ساعة</span></aside>
<a class="start" rel="noreferrer" href="https://tawallaha.com/partners">تسجيل جديد أو دخول الشركاء</a><a rel="noreferrer" href="${chatLink('سجلني كمزود')}">استقبل الطلبات على واتساب</a>
<small>التجربة مجانية. التفعيل ٦ ساعات وحتى ٥ دعوات. اكتب «أوقف استقبال الطلبات» متى ما حبيت. رقم العميل لا يظهر لك، ومشاركة رقم نشاطك اختيارية. العرض لا يؤكد حجزًا.</small>
<p>وصلك رابط طلب من عميل؟ افتحه وقدّم عرضك مجانًا بدون تسجيل.</p><a href="/privacy">سياسة الخصوصية</a></main></html>`
  return new Response(method === 'HEAD' ? null : body, {
    headers: {
      'content-type': 'text/html;charset=utf-8',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  })
}

export function publicNumbers(sources: Iterable<string>) {
  const numbers = new Set<string>()
  for (const value of sources) {
    try {
      const u = new URL(value)
      if (u.protocol !== 'https:' || u.username || u.password || u.port) continue
      const n =
        u.hostname === 'wa.me'
          ? u.pathname.match(/^\/(\d+)\/?$/)?.[1]
          : u.hostname === 'api.whatsapp.com' && u.pathname === '/send'
            ? u.searchParams.get('phone')
            : null
      if (n && /^[1-9]\d{7,14}$/.test(n) && n !== number) numbers.add(n)
    } catch {
      continue
    }
  }
  return [...numbers].slice(0, 3)
}

export function shareDraft(c: Collection, base: string, selected?: string) {
  const ar = c.language === 'ar'
  const request =
    (ar
      ? 'السلام عليكم، كم السعر وأقرب موعد؟ ردّ هنا مجانًا بدون تسجيل'
      : 'Could you quote a price and earliest time? Reply free via the link or WhatsApp without signing up.') +
    '\n' +
    base +
    '/' +
    c.token
  const targets = selected ? [selected] : c.contacts?.length ? c.contacts : ['']
  return [
    ar
      ? 'راجع الجهة قبل الإرسال. هذا يفتح مسودة من واتسابك ويظهر رقمك للمستلم عند إرسالها.'
      : 'Check the recipient. Sending this draft from your WhatsApp reveals your number.',
    ...targets.map((n) => (n ? '+' + n + '\n' : '') + chatLink(request, n)),
    ar ? 'لجهة أخرى اكتب «جهز للمحل» ثم رقمها.' : 'For another shop type “Draft for” and its number.',
  ].join('\n')
}
export function shareCommand(s: Tasks, text: string, base: string) {
  const m = digits(text).match(/^(?:شارك الطلب|جهّ?ز للمحل|draft for|share request)(?:\s+(.+))?$/iu)
  if (!m) return
  const ar = /\p{Script=Arabic}/u.test(text)
  if (!s.collection)
    return ar ? 'راجع الوصف واكتب «اعتمد الرابط» أولًا.' : 'Review and approve the link first.'
  if (s.collection.appointment) return ar ? 'عندك موعد قيد المتابعة.' : 'Appointment in progress.'
  const n = m[1]
    ?.replace(/[ ()-]/g, '')
    .replace(/^05(\d{8})$/, '9665$1')
    .replace(/^\+/, '')
  if (m[1] && (!n || !/^[1-9]\d{7,14}$/.test(n) || n === number))
    return ar ? 'اكتب رقم المحل مع مفتاح الدولة.' : 'Include the country code.'
  return shareDraft(s.collection, base, n)
}

export const guestStart = /^(?:عرض تولاها|tawallaha quote)\s+([a-f0-9]{64})\/([a-f0-9]{32})$/i
export const partnerReady = /^(?:متاح|available)(?:\s+([a-f0-9]{8}))?$/i
export const quoteText = /^(?:عرض|quote)\s+([a-f0-9]{8})\s*\|(.+)$/i
export type MarketRequest = {
  providerKey?: string
  provider: string
  ticket: string
  guest: boolean
  fields?: Record<string, string>
  contact?: string
}
export function parseQuote(raw: string, guest: boolean) {
  const fields = digits(raw)
    .split('|')
    .map((x) => x.trim())
  const contact = /^(تواصل|contact)$/i.test(fields.at(-1) ?? '')
  if (contact) fields.pop()
  const name = guest ? fields.shift() : ''
  if (fields.length !== 2 || (guest && !name)) return
  const price = fields[0].match(
    /^(?:(كشف|visit)\s+)?(\d+(?:[.٫]\d{1,2})?)\s*(ريال(?: سعودي)?|[a-z]{3})$/iu,
  )
  if (!price) return
  return {
    contact,
    fields: {
      name: name ?? '',
      price: price[2],
      currency: price[3].startsWith('ريال') ? 'SAR' : price[3].toUpperCase(),
      kind: price[1] ? 'visit' : 'total',
      slot: fields[1],
      agree: 'yes',
    },
  }
}
export function instructions(code: string, guest: boolean, contact: boolean, ar: boolean) {
  const example = ar
    ? 'عرض ' + code + ' | ' + (guest ? 'ورشة النور | ' : '') + '١٢٠ ريال | بعد ساعة'
    : 'Quote ' + code + ' | ' + (guest ? 'My shop | ' : '') + '120 SAR | in one hour'
  return [
    ar
      ? 'أرسل السعر الكامل والوقت بهذا الشكل لمشاركتهما مع صاحب الطلب فقط'
      : 'Send a total and time in this format to share with the requester only',
    example,
    ar ? 'للكشف فقط اكتب «كشف ٥٠ ريال» بدل السعر الكامل.' : 'For a visit fee use “visit 50 SAR”.',
    contact
      ? ar
        ? 'لمشاركة رقم نشاطك أضف «| تواصل» آخر الرسالة.'
        : 'Append “| contact” to share your number.'
      : '',
    guest
      ? ar
        ? 'عرض واحد مجاني خلال ١٥ دقيقة أو حتى إغلاق الطلب. بدون تسجيل.'
        : 'One free quote within 15 minutes or until closed. No signup.'
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}
