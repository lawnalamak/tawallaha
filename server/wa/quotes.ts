import { chatLink } from './market.js'
import { fastest, speedQuestion } from './availability.js'
import { appointmentStatus } from './appointment.js'
import {
  clock,
  copy,
  digits,
  draftTtl,
  linkTtl,
  predates,
  unapprovable,
  type Tasks,
  type Collection,
  type Offer,
} from './tasks.js'
import { languageHint } from './languages.js'

import { budgetIn, currencies, difference, type Budget } from './prices.js'
const unsafe =
  /(?:\p{Nd}[ .()-]*){6}|@|https?|www|\.(?:com|net|org|sa)|رقم[ي ]|ميزاني|حدي |عنواني|اسمي|جوالي|كلمة المرور|رمز التحقق|مبنى|شارع|هويتي|ميزانية|budget|my phone|phone number|address|street|password|passport|\p{Cf}|\p{Cc}/iu
const ordinary = /^[\p{L}\p{M}\p{N} ,،.؟?!()\-]+$/u
const valid = (v: string, max: number) =>
  v.length >= 2 && v.length <= max && ordinary.test(v) && !unsafe.test(v) && /\p{L}/u.test(v)
const makeToken = () => crypto.randomUUID().replaceAll('-', '')

export function compare(c: Collection) {
  const m = copy(c.language)
  if (c.appointment) return appointmentStatus(c)
  if (!c.offers.length) return m.pending
  const live = c.offers.filter((o) => !o.withdrawn)
  if (!live.length)
    return c.language === 'ar'
      ? 'ما بقي عرض متاح. اكتب «دور لي جهات» للبحث عن بدائل.'
      : 'No active offers. Type “Find providers”.'
  const lines = live.map(
    (o) =>
      '#' +
      (c.offers.indexOf(o) + 1) +
      ' · ' +
      o.name +
      (o.guestId ? (c.language === 'ar' ? ' (ضيف غير موثّق)' : ' (unverified guest)') : '') +
      ' · ' +
      (o.kind === 'total' ? m.total : m.visit) +
      ' · ' +
      o.price +
      ' ' +
      o.currency +
      ' · ' +
      o.slot +
      (o.previousPrice
        ? (c.language === 'ar' ? ' · قبل التخفيض ' : ' · previously ') +
          o.previousPrice +
          ' ' +
          o.currency
        : '') +
      (o.contact ? '\nhttps://wa.me/' + o.contact : ' '),
  )
  const best: string[] = []
  for (const code of new Set(live.map((o) => o.currency))) {
    const totals = live.filter((o) => o.currency === code && o.kind === 'total')
    if (totals.length < 2) continue
    const low = Math.min(...totals.map((o) => o.price))
    best.push(
      m.low +
        ' · ' +
        low +
        ' ' +
        code +
        ' · ' +
        totals
          .filter((o) => o.price === low)
          .map((o) => '#' + (c.offers.indexOf(o) + 1))
          .join(' / '),
    )
  }
  if (c.budget) {
    const b = c.budget
    const exact = live.filter((o) => o.currency === b.currency && o.kind === 'total')
    if (exact.length)
      best.push(difference(Math.min(...exact.map((o) => o.price)), b, c.language === 'ar'))
    else if (b.currency === 'ريال' && live.some((o) => o.kind === 'total'))
      best.push(
        c.language === 'ar'
          ? 'حدّد العملة للمقارنة، مثل «ميزانيتي ٥٠٠ ريال سعودي».'
          : 'Specify a currency, e.g. “Budget 500 SAR”.',
      )
  }
  const partnerOffer = c.offers.findIndex(
    (o) => !o.withdrawn && c.invites?.some((i) => i.id === o.nonce && !i.requested),
  )
  if (partnerOffer >= 0)
    best.push(
      c.language === 'ar'
        ? 'لطلب تحسين السعر من المزوّد عبر تولاها اكتب «اطلب تخفيض ' + (partnerOffer + 1) + '».'
        : 'To request an improved price, type “Request discount ' + (partnerOffer + 1) + '”.',
    )
  const selectable = live.find((o) => o.coordinate && c.invites?.some((i) => i.id === o.nonce))
  if (selectable) {
    const n = c.offers.indexOf(selectable) + 1
    best.push(
      c.language === 'ar'
        ? 'لتنسيق الموعد اختر رقم العرض، مثل «اعتمد ' + n + '». براجع معك التفاصيل أولًا.'
        : 'To arrange a slot, type “Pick ' + n + '”. You will review it before sending.',
    )
  }
  const negotiate =
    c.language === 'ar'
      ? 'لصياغة رسالة تفاوض اكتب «فاوض العرض الأول».'
      : 'For a negotiation draft type “Negotiate quote 1”.'
  return [
    m.offers + ' · ' + c.summary,
    ...(live.length > 1 && live.some((o) => o.submittedAt && o.slot.match(/بعد|خلال|within|in /iu))
      ? [fastest(c, Date.now())]
      : []),
    ...lines,
    ...best,
    m.caution,
    ...(c.invites ? [] : [negotiate]),
    m.close,
  ].join('\n')
}

const closing =
  /^(?:[إا]لغاء الطلب|[أا]لغ[يِ]? الطلب|قفل الرابط|[إا]غلاق الطلب|cancel request|close link)$/iu
const command = (text: string) => text.trim().replace(/[.!؟?]+$/u, '')
/** The words that close an open request, as quoteCommand reads them. */
export const closesRequest = (text: string) => closing.test(command(text))

const late = {
  close: [
    'ما أقدر أتأكد إن رسالة الإلغاء أرسلتها بعد طلبك الحالي، فما أغلقته. إذا تبي إغلاقه اكتب «إلغاء الطلب» مرة ثانية.',
    'I cannot tell that this was sent after your current request, so nothing was cancelled. Send “Cancel request” again.',
  ],
  approve: [
    'ما أقدر أتأكد إن رسالة الاعتماد أرسلتها بعد طلبك الحالي، فما اعتمدت شي. راجع النص واكتب «اعتمد الرابط» من جديد.',
    'I cannot tell that this was sent after your current request, so nothing was approved. Check the text and send “Approve link” again.',
  ],
  change: [
    'ما أقدر أتأكد إن رسالتك أرسلتها بعد طلبك الحالي، فما غيّرت فيه شي. إذا تبي تغيّره أرسلها مرة ثانية.',
    'I cannot tell that this was sent after your current request, so nothing was changed. Send it again.',
  ],
  pick: [
    'ما أقدر أتأكد إن اختيارك أرسلته بعد طلبك الحالي، فما اعتمدت شي. اكتب «عروضي» واختر من جديد.',
    'I cannot tell that this was sent after your current request, so nothing was picked. Type “My quotes” and choose again.',
  ],
  voided: [
    'هذا الطلب أقدم من إلغائك، فما فتحته. إذا تبيه أرسله مرة ثانية.',
    'This request is older than your cancellation, so it was not opened. Send it again if you still want it.',
  ],
}
/** The reply to a message that is not known to be newer than what it would act on. */
export const lateNotice = (kind: keyof typeof late, language: string) =>
  late[kind][language === 'ar' ? 0 : 1]

/** `stamp` is Meta's time of the message, in seconds. */
export function quoteCommand(s: Tasks, text: string, now: number, base: string, stamp?: number) {
  const language = languageHint(text)
  const m = copy(language)
  const c = s.collection
  const raw = command(text)
  const ar = language === 'ar'
  if (c && speedQuestion.test(raw) && raw.length < 85 && !/^(?:اجمع|طلب جديد|get quotes)/iu.test(raw))
    return fastest({ ...c, language }, now, raw)
  const b = budgetIn(raw)
  if ((c || s.proposal) && /^(?:ميزانيتي|حدي|ميزانية الطلب|my limit is|budget)\s/iu.test(raw)) {
    if (!b)
      return ar
        ? 'كم ميزانيتك وبأي عملة؟ مثل «ميزانيتي ٥٠٠ ريال سعودي».'
        : 'Include the currency, e.g. “Budget 500 SAR”.'
    if (c) c.budget = b
    else if (s.proposal) s.proposal.budget = b
    const line = privateLimit(b, ar)
    return line + '\n' + (c ? compare(c) : m.review + '\n«' + s.proposal!.summary + '»\n' + m.consent)
  }
  if (
    c &&
    /^(?:وش (?:تنصحني|تختار|الأفضل|الافضل|الأرخص|الارخص)|(?:اي|أي) عرض (?:أفضل|افضل|آخذ|اختار|أختار)|وش أرخص عرض|وش احسن عرض|وش رايك بالعروض|وش أفضل عرض|which (?:one|offer|quote) (?:is cheapest|is best|should i choose)|cheapest quote)$/iu.test(
      raw,
    )
  )
    return compare({ ...c, language })
  const ordinals = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن']
  const english = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth']
  const numbered = digits(raw)
    .replace(/(?:الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن)$/u, (w) =>
      String(1 + ordinals.indexOf(w.replace('الاول', 'الأول'))),
    )
    .replace(
      /^negotiate (?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth)(?: quote)?$/i,
      (_, w: string) => 'negotiate quote ' + (english.indexOf(w.toLowerCase()) + 1),
    )
  const draft = numbered.match(
    /^(?:فاوض(?: لي)?(?: على)?(?: (?:العرض|صاحب العرض))?(?: رقم)?|negotiate(?: quote)?)\s*#?(\d+)$/iu,
  )
  if (draft && !c && !s.proposal) return
  if (draft) {
    const o = c?.offers[Number(draft[1]) - 1]
    if (!o)
      return language === 'ar'
        ? 'ما لقيت العرض. اكتب «عروضي» للتأكد من رقمه.'
        : 'Quote not found. Type “My quotes” to see available quotes.'
    const price = o.price + ' ' + o.currency
    if (language === 'ar')
      return (
        'مسودة ترسلها بنفسك لصاحب العرض #' +
        draft[1] +
        '\nالسلام عليكم، شكرًا لعرضكم بمبلغ ' +
        price +
        '، ' +
        (o.kind === 'visit'
          ? 'هل تخصمون رسوم الكشف من الإصلاح؟ وكم التكلفة الكاملة المتوقعة؟'
          : 'هل فيه مجال لتخفيض الإجمالي؟ وهل يشمل كل الرسوم؟') +
        ' وهل الموعد المقترح ما زال متاحًا؟'
      )
    return (
      'Unsent draft for quote #' +
      draft[1] +
      '\nThank you for quoting ' +
      price +
      '. ' +
      (o.kind === 'visit'
        ? 'Is the visit fee credited towards the work? What total should I expect?'
        : 'Can you improve the total and confirm that all fees are included?') +
      ' Is the proposed time still available?'
    )
  }
  if (closing.test(raw)) {
    if (stamp !== undefined) {
      if (predates(s, stamp)) return lateNotice('close', language)
      s.closedThrough = Math.max(s.closedThrough ?? 0, stamp)
    }
    if (!c && !s.proposal) return m.none
    delete s.collection
    delete s.proposal
    return m.closed
  }
  if (!c && !s.proposal && /^(?:قارن العروض|compare quotes)$/iu.test(raw)) return
  if (
    /^(?:عروضي|وش وصل|وش وصلني|وش صار (?:على |في |ب)طلبي|قارن العروض|طلباتي|my quotes|compare quotes|رابط الطلب|quote link)$/iu.test(
      raw,
    )
  ) {
    if (!c) return s.proposal ? m.review + '\n' + s.proposal.summary + '\n' + m.consent : m.none
    return (
      compare(c) +
      '\n' +
      base +
      '/' +
      c.token +
      '\n' +
      m.until +
      ' · ' +
      clock(c.expires) +
      ' ' +
      m.times
    )
  }
  if (/^(?:[اإ]عتمد الرابط|اعتمد الرابط|فعّ?ل الرابط|approve link)$/iu.test(raw)) {
    if (c) return m.link + '\n' + base + '/' + c.token + '\n' + m.close
    const p = s.proposal
    if (!p || p.until <= now) return m.none
    if (stamp !== undefined && unapprovable(s, stamp))
      return lateNotice('approve', language) + '\n«' + p.summary + '»'
    const token = makeToken()
    s.collection = {
      token,
      contacts: p.contacts,
      matches: p.matches,
      summary: p.summary,
      budget: p.budget,
      expires: now + linkTtl,
      offers: [],
      language: p.language,
    }
    delete s.proposal
    return m.link + ' · ' + p.summary + '\n' + base + '/' + token + '\n' + m.share + '\n' + m.close
  }
  const create = raw.match(
    /^(?:(?:[اأ]جمع|جمع|جيب|هات|اطلب)(?: لي)? عروض(?: (?:[اأ]سعار|سعر))?|(?:رابط|طلب) عروض(?: (?:[اأ]سعار|سعر))?|عدّ?ل الطلب|get quotes(?: for)?|collect quotes(?: for)?|edit request)(?:[\s:،-]+([\s\S]+))?$/iu,
  )
  if (!create) return
  const summary = create[1]?.trim() ?? ''
  const stripped = b
    ? summary
        .replace(
          /(?:[،, ]+و?(?:ميزانيتي|حدي|ميزانية الطلب|budget|my limit is)\s*(?:is |of )?[\p{Nd}.,٫٬]+\s*(?:ريال سعودي|ريالات|ريال|ر\.س|درهم إماراتي|دولار أمريكي|[a-z]{3}))$/iu,
          '',
        )
        .trim()
    : summary
  return previewQuote(s, stripped, language, now, b, stamp)
}

function privateLimit(b: Budget, ar: boolean) {
  return (
    (ar ? 'ميزانيتك الخاصة، ما تظهر في الرابط · ' : 'Private budget, hidden from providers · ') +
    b.amount +
    ' ' +
    b.currency
  )
}
export function previewQuote(
  s: Tasks,
  summary: string,
  language: string,
  now: number,
  budget?: Budget,
  stamp?: number,
) {
  const m = copy(language)
  if (s.collection) return m.active
  if (stamp !== undefined) {
    if (stamp < (s.closedThrough ?? 0)) return lateNotice('voided', language)
    if (predates(s, stamp)) return lateNotice('change', language)
  }
  delete s.proposal
  if (
    !valid(summary, 180) ||
    summary.length < 5 ||
    /\p{Nd}\s*(?:ريال|درهم|دينار|دولار|جنيه|ر\.س|sar|aed|usd|gbp|eur)|\b(?:sar|aed|usd|gbp|eur)\s*\p{Nd}/iu.test(
      summary,
    )
  )
    return m.ask
  s.proposal = {
    summary,
    language,
    until: now + draftTtl,
    budget,
    since: stamp,
    rev: makeToken(),
  }
  return (
    m.review +
    '\n«' +
    summary +
    '»\n' +
    (budget ? privateLimit(budget, language === 'ar') + '\n' : '') +
    m.consent
  )
}

export function addOffer(c: Collection, body: URLSearchParams, now: number) {
  if (c.appointment && c.appointment.stage !== 'review') return 409
  const field = (k: string) => digits(body.get(k)?.trim() ?? '')
  const price = field('price').replace('٫', '.')
  const name = field('name'),
    slot = field('slot'),
    kind = field('kind'),
    currency = field('currency'),
    nonce = field('nonce')
  if (
    !/^[a-f0-9]{32}$/.test(nonce) ||
    !valid(name, 40) ||
    !(valid(slot.replace(/(\d):(\d)/g, '$1 $2'), 60) || /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(slot)) ||
    !['visit', 'total'].includes(kind) ||
    !currencies.some((x) => x === currency) ||
    !/^\d{1,7}(?:\.\d{1,2})?$/.test(price) ||
    Number(price) <= 0 ||
    field('agree') !== 'yes'
  )
    return 400
  if (
    c.offers.some(
      (o) =>
        o.nonce === nonce &&
        (o.name !== name ||
          o.price !== Number(price) ||
          o.slot !== slot ||
          o.kind !== kind ||
          o.currency !== currency),
    )
  )
    return 400
  const offer: Offer = {
    name,
    slot,
    kind: kind as Offer['kind'],
    currency,
    price: Number(price),
    nonce,
    submittedAt: now,
  }
  if (
    c.offers.some(
      (o) =>
        o.nonce === nonce ||
        (o.name === name &&
          o.price === offer.price &&
          o.slot === slot &&
          o.kind === kind &&
          o.currency === currency),
    )
  )
    return 200
  if (c.offers.length >= 8) return 409
  delete c.checkAt
  c.offers.push(offer)
  c.notifyAt ??= now + 1500
  return 201
}

const esc = (v: string) =>
  v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export function page(
  status: number,
  c?: Collection,
  partner?: string,
  revision = false,
  allowContact = false,
  guestRef?: string,
) {
  const success = status === 201 || (status === 200 && !c)
  const en = c?.language === 'en'
  const label = (a: string, b: string) => (en ? b : a)
  const form = c && status === 200
  const title = form
    ? revision
      ? label('حدّث عرضك', 'Update quote')
      : label('قدّم عرضك', 'Send your quote')
    : success
      ? 'وصل عرضك إلى الطلب · Submitted'
      : status === 400
        ? 'راجع الحقول وارجع للمحاولة · Check the fields'
        : status === 409
          ? 'اكتمل عدد العروض · Full'
          : 'الرابط غير متاح · Link closed'
  const html = `<!doctype html><html lang="${en ? 'en' : 'ar'}" dir="${en ? 'ltr' : 'rtl'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تولاها · Tawallaha</title>
 <style>*{box-sizing:border-box}body{margin:0;background:#f1f6ff;color:#162445;font:16px/1.6 system-ui}main{margin:4vh auto;padding:26px;max-width:510px;width:94%;background:white;border-radius:24px;box-shadow:0 10px 42px #00267b0c}b,a{color:#134cd7}h1{font-size:25px;margin:8px 0}p{background:#eef5ff;border-radius:12px;padding:12px;overflow-wrap:anywhere}label{display:block;font-weight:600;margin:12px 0}input,select,button{display:block;font:inherit;width:100%;border:1px solid #bccae1;border-radius:10px;padding:9px;background:white;color:inherit}input:focus,select:focus{outline:2px solid #134cd7}input[type=checkbox]{display:inline;width:18px;height:18px;vertical-align:middle}button{background:#134cd7;color:white;cursor:pointer;font-weight:bold;border:0;padding:12px}small{color:#475977}section{display:grid;grid-template-columns:1.4fr 1fr;gap:10px}section label{margin:0}</style>
 <main><b>تولّاها · Tawallaha</b><h1>${title}</h1>
 ${
   form
     ? `<p dir="auto">${esc(c.summary)}</p><small>${label('عرض مبدئي فقط. لا تضف رقم جوال أو عنوانًا.', 'Estimate only. Omit phone numbers and addresses.')}</small>
 ${guestRef ? '<p><a rel="noreferrer" href="' + chatLink((en ? 'Tawallaha quote ' : 'عرض تولاها ') + guestRef) + '">' + label('قدّم عرضك من واتساب مجانًا بدون تسجيل', 'Quote in WhatsApp for free without signup') + '</a><br><small>' + label('أرسل الرسالة الجاهزة لتولاها، أو عبّئ النموذج هنا.', 'Send the prepared message to Tawallaha or fill in the form here.') + '</small></p>' : ''}
 <form method="post"><input type="hidden" name="nonce" value="${makeToken()}">
 <label>${label('اسم النشاط أو لقبك', 'Business name or alias')}<input name="name" ${partner ? 'readonly value="' + esc(partner) + '"' : ''} required maxlength="40" autocomplete="off"></label>
 <label>${label('وش يشمل السعر؟', 'Price covers')}<select name="kind" required><option value="">—</option><option value="total">${label('الخدمة كاملة', 'Full service')}</option><option value="visit">${label('الكشف أو الزيارة فقط', 'Visit only')}</option></select></label>
 <section><label>${label('السعر', 'Price')}<input name="price" inputmode="decimal" maxlength="10" required></label><label>${label('العملة', 'Currency')}<select name="currency" required><option value="">—</option>${currencies.map((x) => '<option>' + x + '</option>').join('')}</select></label></section>
 <label>${label('أقرب موعد متاح', 'Earliest availability')}<input name="slot" placeholder="${label('بعد ٢٠ دقيقة', 'In 20 minutes')}" required maxlength="60"></label>
 <label><input type="checkbox" name="agree" value="yes" required> ${label('أوافق على مشاركة عرضي مع صاحب الطلب فقط.', 'Share my quote with the requester only.')}</label>
 ${partner && allowContact ? '<label><input type="checkbox" name="coordinate" value="yes"> ' + label('أستقبل طلب تأكيد الموعد ومتابعة التنفيذ على واتساب لهذا العرض. لا يثبت الموعد حتى أوافق. يتطلب تحديد مشاركة رقم النشاط أدناه حتى ينسق العميل الوصول معي.', 'Allow appointment requests and status updates on WhatsApp. I must confirm the slot. Requires agreeing to share the business number below.') + '</label>' : ''}
 ${partner && allowContact ? '<label><input type="checkbox" name="contact" value="yes"> ' + label('أوافق على إظهار رقم واتساب نشاطي المسجّل لصاحب الطلب للتواصل معي.', 'Show my registered WhatsApp business number to this requester so they can contact me.') + '</label>' : ''}
 <button>${label('إرسال العرض', 'Send quote')}</button></form>`
     : ''
 }
 <small>${success ? 'لا يوجد حجز أو التزام بالدفع. No booking or payment. ' : ''}<a href="/privacy" rel="noreferrer">الخصوصية · Privacy</a></small></main></html>`
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
