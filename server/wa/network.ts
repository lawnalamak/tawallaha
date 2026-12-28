import { relatedServices } from './agents.js'
import { digits, minute, windowMs, type Collection, type Tasks } from './tasks.js'
import type { Environment } from './worker.js'

export const token = () => crypto.randomUUID().replaceAll('-', '')
export const join =
  /^(?:سجّ?لني (?:ك?مزود|ك?مزوّد|ك?شريك)|انضم كمزود|تسجيل مزود|join as provider|provider signup)$/iu
export const leave =
  /^(?:[اإ]لغاء تسجيل(?:ي)?(?: كمزود)?|[اأ]وقف (?:طلبات المزود|استقبال الطلبات)|وقف استقبال الطلبات|leave network|stop provider requests)$/iu
export const matchesCommand =
  /^(?:دور لي مزودين|من المتاح|مين متاح|المزودين المتاحين|طابق الطلب|شوف مين متاح|find matches|available providers)[؟?]?$/iu
export const dispatchCommand =
  /^(?:(?:إيه|ايه|اي|نعم|تمام|yes)[،, ]+)?(?:[أا]رسل (?:لهم|للجهات|للمزودين)|ارسلها لهم|send to them|send to providers)[.!]?$/iu
export function singleRecipient(text: string) {
  const m = digits(text)
    .replace(/^([أا]رسل )لل/u, '$1إلى ال')
    .match(
      /^(?:[اأ]رسل (?:ل|إلى |الى )(?:رقم )?|send (?:only )?to )(الأول|الاول|الثاني|الثالث|first|second|third|[1-3])(?: فقط| بس| only)?[.!]?$/iu,
    )
  if (!m) return
  const word = m[1].toLowerCase()
  return (
    Number(word) ||
    (['الأول', 'الاول', 'first'].includes(word) ? 1 : ['الثاني', 'second'].includes(word) ? 2 : 3)
  )
}
export type Partner = {
  allowContact?: boolean
  name: string
  city: string
  service: string
  key: string
  expires: number
}
export type Candidate = Partner & { id: string }
export type Profile = {
  accountAccess?: { email?: string; details: import('./accounts.js').Details; saved: boolean }
  session: string
  until: number
  number: string
  active?: Partner
  invitations: {
    id: string
    at: number
    followup?: boolean
    owner?: string
    code?: string
    callUntil?: number
    called?: boolean
    closed?: boolean
  }[]
}
export type Preview = { list: Candidate[]; until: number }
export type Invitation = {
  allowContact?: boolean
  id: string
  provider: string
  key: string
  name: string
  state: 'pending' | 'accepted' | 'uncertain'
  delivery?: import('./delivery.js').Receipt
  revised?: boolean
  requested?: boolean
  /** Partner portal writes on this invitation, so a resend is never written twice. */
  writes?: { key: string; print: string }[]
}
export type InviteMessage = { providerKey: string; ticket: string; owner: string; followup: boolean }
type Port = {
  get<T>(k: string): Promise<T | undefined>
  put<T>(k: string, v: T): Promise<void>
  setAlarm(t: number): Promise<void>
  deleteAll(): Promise<void>
}
type Command =
  | { op: 'list'; summary: string; owner: string }
  | { op: 'join'; candidate: Candidate }
  | { op: 'leave'; id: string; key: string }
const directoryKey = 'network/v1/'
export const directoryId = (env: Environment) =>
  env.CHATS.idFromName(directoryKey + env.WABA_ID + '/' + env.PHONE_ID)
function words(s: string) {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u064b-\u065fـ]/gu, '')
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .map((w) =>
      w
        .replace(/^(?:بال|لل|ال)(?=.{3})/u, '')
        .replace(/^(?:و|ل|ب)(?=ال)/u, '')
        .replace(/^[لبو](?=تصليح$|اصلاح$|صيانه$|مكيفات?$|تكييف$)/u, '')
        .replace(/^(مكيف)ات$/u, '$1')
        .replace(/^(?:مكيف|تكييف|تكييفات)$/u, 'مكيف')
        .replace(/^(?:تصليح|اصلاح|صيانه)$/u, 'صيانه'),
    )
}
function local(p: Partner, summary: string) {
  const text = words(summary)
  return words(p.city).every((w) => text.some((t) => [w, 'ل' + w, 'ب' + w, 'و' + w].includes(t)))
}
export function matches(p: Partner, summary: string) {
  const text = words(summary)
  const matchesTerm = (word: string) =>
    text.some((t) => t === word || t === 'ل' + word || t === 'ب' + word || t === 'و' + word)
  if (!words(p.city).every(matchesTerm)) return false
  const service = words(p.service)
  if (service.every(matchesTerm)) return true
  const canonical = (parts: string[]) =>
    parts
      .join(' ')
      .replace(/(^| )[لبو]?(?:تغيير|تبديل|اصلاح|صيانه) (?:كفر|اطار)(?:ات)?(?= |$)/gu, '$1بنشر متنقل')
      .replace(/(^| )[لبو]?(?:فني|صيانه) مكيف(?= |$)/gu, '$1صيانه مكيف')
      .replace(/(^| )[لبو]?نقل (?:عفش|اثاث)(?= |$)/gu, '$1نقل اثاث')
      .split(' ')
  const needs = canonical(text)
  return canonical(service).every((w) => needs.includes(w))
}
// One bounded directory for the pilot. It stores no phone numbers or customer requests.
export async function directory(db: Port, cmd?: Command) {
  const now = Date.now()
  let rows = ((await db.get<Candidate[]>('partners')) ?? []).filter((p) => p.expires > now)
  if (cmd?.op === 'list')
    return Response.json(rows.filter((p) => p.id !== cmd.owner && local(p, cmd.summary)))
  if (cmd?.op === 'join') {
    rows = rows.filter((p) => p.id !== cmd.candidate.id)
    if (rows.length >= 200) return new Response(null, { status: 409 })
    rows.push(cmd.candidate)
  }
  if (cmd?.op === 'leave') rows = rows.filter((p) => p.id !== cmd.id || p.key !== cmd.key)
  if (rows.length)
    await Promise.all([db.put('partners', rows), db.setAlarm(Math.min(...rows.map((p) => p.expires)))])
  else await db.deleteAll()
  return Response.json([])
}
export async function registry(env: Environment, cmd: Command) {
  const db = env.CHATS.get(directoryId(env))
  const response = await db.fetch(
    new Request('https://chat.internal/directory', { method: 'POST', body: JSON.stringify(cmd) }),
  )
  if (!response.ok) throw new Error('registry unavailable')
  return (await response.json()) as Candidate[]
}
export function validPartner(body: URLSearchParams, expires: number): Partner | undefined {
  const field = (name: string) => body.get(name)?.trim().replace(/ +/g, ' ') ?? ''
  const service = field('service'),
    city = field('city'),
    name = field('name')
  if (
    body.get('agree') !== 'yes' ||
    ![service, city, name].every((x) => /^[\p{L}\p{M} ]{2,32}$/u.test(x) && words(x).length > 0) ||
    words(service).length > 4 ||
    words(city).length > 3
  )
    return
  return { name, city, service, key: token(), expires, allowContact: body.get('contact') === 'yes' }
}
export async function providerActive(env: Environment, id: string, key: string, ticket?: string) {
  try {
    const provider = env.CHATS.get(env.CHATS.idFromString(id))
    const check = await provider.fetch(
      new Request('https://chat.internal/available', {
        method: 'POST',
        body: JSON.stringify({ key, ticket }),
      }),
    )
    return check.status === 204
  } catch {
    return false
  }
}
export async function previewMatches(env: Environment, owner: string, s: Tasks, alternatives = false) {
  const request = s.collection ?? s.proposal
  if (!request) return 'أرسل طلبك أولًا، مثل «اجمع لي عروض لنقل أثاث في الجبيل».'
  const ar = request.language === 'ar'
  if (s.collection?.invites?.length && !alternatives) return report(s.collection)
  delete request.matches
  // No one is offered when nothing could be sent to them.
  if (!outreachOn(env))
    return ar
      ? 'التواصل مع المسجّلين عبر واتساب متوقف حاليًا. ما أرسلت طلبك لأحد.'
      : 'Contacting registered providers over WhatsApp is off. Nothing was sent.'
  const previous = new Set(s.collection?.invites?.map((i) => i.provider))
  const localPartners = (await registry(env, { op: 'list', owner, summary: request.summary })).filter(
    (p) => !previous.has(p.id),
  )
  const exact = localPartners.filter((p) => matches(p, request.summary))
  const candidates = exact.slice(0, 12)
  if (candidates.length < 3 && candidates.length < localPartners.length) {
    const others = localPartners.filter((p) => !exact.includes(p))
    const labels = await relatedServices(
      { key: env.OPENAI_API_KEY, model: env.OPENAI_MODEL, search: false },
      request.summary,
      [...new Set(others.map((p) => p.service))],
    )
    candidates.push(
      ...labels
        .flatMap((label) => others.filter((p) => p.service === label))
        .slice(0, 12 - candidates.length),
    )
  }
  const ready = await Promise.all(candidates.map((p) => providerActive(env, p.id, p.key)))
  const list = candidates.filter((_, i) => ready[i]).slice(0, 3)
  if (!list.length) {
    delete request.matches
    return ar
      ? 'ما لقيت مزوّد مسجّل ومتاح يطابق الوصف الآن. ما أرسلت الطلب لأحد.'
      : 'No available registered provider matched. Nothing was sent.'
  }
  request.matches = { list, until: Math.min(Date.now() + 5 * minute, ...list.map((p) => p.expires)) }
  const names = list.map((p, i) => i + 1 + '. ' + p.name + ' · ' + p.service + ' · ' + p.city).join('\n')
  return [
    '«' + request.summary + '»',
    ar
      ? 'هذي جهات مسجّلة بنفسها، ما تأكدنا من هويتها أو موعدها بعد.'
      : 'Registered providers, identity and availability unverified.',
    names,
    ar
      ? 'أطلب منهم السعر وأقرب موعد؟ اكتب «أرسل لهم» خلال ٥ دقائق لمشاركة الوصف وتنبيهات العروض لمدة ٦ ساعات. أو «أرسل للأول فقط». رقمك وميزانيتك الخاصة ما تظهر.'
      : 'Reply “Send to them” within 5 minutes to share this description and get quote updates for 6 hours. Your number and private budget are hidden. To pick one, type “Send to 1”.',
  ].join('\n')
}
export function report(c: Collection) {
  const list = c.invites ?? []
  const n = list.filter((x) => x.state === 'accepted' || x.delivery).length
  const delivered = list.filter((x) => x.delivery === 'delivered' || x.delivery === 'read').length
  const failed = list.filter((x) => x.delivery === 'failed').length
  const ar = c.language === 'ar'
  if (n === 0 && !c.offers.length)
    return ar
      ? 'ما تأكد إرسال أي دعوة. اكتب «دور لي جهات» للبحث عن بدائل.'
      : 'No invitation confirmed. Type “Find providers” for alternatives.'
  if (delivered || failed) {
    const waiting = list.length - delivered - failed
    const counts = ar
      ? 'وصلت الدعوة إلى ' +
        delivered +
        ' من ' +
        list.length +
        ' · تعذّر التسليم ' +
        failed +
        ' · بانتظار التأكيد ' +
        waiting
      : 'Delivered ' +
        delivered +
        ' of ' +
        list.length +
        ' · Failed ' +
        failed +
        ' · Unconfirmed ' +
        waiting
    const replies = ar ? 'العروض المستلمة · ' : 'Offers received · '
    const help =
      failed === list.length && !c.offers.length
        ? ar
          ? 'اكتب «دور لي جهات» للبحث عن بدائل.'
          : 'Type “Find providers” for alternatives.'
        : ar
          ? 'للمتابعة اكتب «وش صار».'
          : 'Type “Request status” for updates.'
    return [counts, replies + c.offers.length, help].join('\n')
  }
  return (
    (ar
      ? 'وافق واتساب على إرسال ' + n + ' من ' + list.length + ' دعوات. ما تأكد الاستلام بعد.'
      : 'WhatsApp accepted ' + n + ' of ' + list.length + ' invitations. Delivery is unconfirmed.') +
    '\n' +
    (ar ? 'العروض المستلمة · ' : 'Offers received · ') +
    c.offers.length +
    '\n' +
    (ar ? 'بنبّهك إذا وصل عرض. للإيقاف «إلغاء الطلب».' : 'Type “My quotes” or “Cancel request”.')
  )
}
export function profileLink(
  s: Tasks,
  number: string,
  base: string,
  now: number,
  /** False while invitations are closed, so the reply promises no requests. */
  outreach = true,
) {
  const until = Math.min(now + 15 * minute, (s.lastInbound ?? 0) * 1000 + windowMs)
  if (until <= now) return 'أعد إرسال طلب التسجيل الآن.'
  s.profile = {
    session: token(),
    number,
    until,
    active: s.profile?.active,
    invitations: s.profile?.invitations ?? [],
  }
  return (
    (outreach
      ? 'سجّل نشاطك لاستقبال طلبات مطابقة لمدة ٦ ساعات. الرابط خاص فيك، لا تشاركه. لإيقاف الطلبات اكتب «أوقف استقبال الطلبات».\n'
      : 'سجّل بيانات نشاطك. دعوات واتساب متوقفة حاليًا. الرابط خاص فيك، لا تشاركه.\n') +
    base +
    '/' +
    s.profile.session
  )
}
/** Shown to a partner while the switch is closed, so a page promises nothing it will not do. */
export const outreachNote =
  '<p><b>دعوات واتساب متوقفة حاليًا.</b> التفعيل يحفظ بياناتك ولا يرسل لك دعوات الآن.</p>'
export function profilePage(status: number, outreach = true, back = '') {
  const note = outreach ? '' : outreachNote
  const content =
    status === 200
      ? `${note}<h1>استقبل طلبات قريبة منك</h1><p>اكتب خدمة واحدة واسم المدينة. يظهر اسم النشاط والخدمة والمدينة قبل ما يختار العميل يرسل لك.</p>
 <form method="post">
 <label>اسم النشاط أو لقبك<input name="name" maxlength="32" required placeholder="مثلاً ورشة الأفق"></label>
 <label>المدينة<input name="city" maxlength="32" required placeholder="الجبيل"></label>
 <label>الخدمة<input name="service" maxlength="32" required placeholder="نقل أثاث"></label>
 <label><input type="checkbox" name="agree" required value="yes"> أوافق على عرض هذه البيانات واستقبال ٥ دعوات كحد أقصى ورسالة تفاوض لكل دعوة على واتساب من تولاها خلال ٦ ساعات. أقدر أوقفها بكتابة «أوقف استقبال الطلبات».</label>
 <label><input type="checkbox" name="contact" value="yes"> أسمح بإظهار رقم نشاطي لصاحب الطلب إذا اخترت مشاركته مرة ثانية عند إرسال العرض. احتفظ بروابط الدعوات لنفسك.</label>
 <button>تفعيل استقبال الطلبات</button></form>`
      : status === 201
        ? outreach
          ? '<h1>أنت متاح الآن</h1><p>نرسل لك إشعارًا عند اختيارك. لا يوجد حجز أو التزام.</p>'
          : '<h1>حفظنا بياناتك</h1>' + note
        : status === 400
          ? '<h1>راجع البيانات</h1><p>استخدم حروفًا ومسافات فقط، وارجع لإكمال النموذج.</p>'
          : '<h1>تعذر فتح التسجيل</h1><p>اطلب رابطًا جديدًا من واتساب.</p>'
  return new Response(
    `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>شركاء تولاها</title><style>*{box-sizing:border-box}body{background:#eff5ff;color:#10274a;font:16px/1.7 system-ui;margin:0}main{background:white;max-width:490px;width:94%;margin:4vh auto;border-radius:24px;padding:24px}h1{font-size:24px}b,a{color:#184ed6}label{display:block;margin:14px 0}input,button{padding:10px;border:1px solid #bacbe4;border-radius:12px;width:100%;display:block;font:inherit}input[type=checkbox]{width:20px;height:20px;display:inline;vertical-align:middle}button{background:#144bd8;color:white;font-weight:bold;margin-bottom:16px}</style><main><b>تولاها · الشركاء</b>${content}${back}<a href="/privacy" rel="noreferrer">الخصوصية</a></main></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html;charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'same-origin',
        'content-security-policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    },
  )
}
export function networkOn(env: Environment) {
  return (
    env.PARTNER_NETWORK === 'on' &&
    env.PILOT === 'on' &&
    env.REPLY_MODE === 'assistant' &&
    !!env.TASKS_ORIGIN
  )
}
/**
 * Invitations, negotiation, coordination and calls to partners over WhatsApp. Closed unless set to
 * exactly 'on': the switchboard is the way to reach a partner. Sign-in and customers do not need it.
 */
export function outreachOn(env: Environment) {
  return networkOn(env) && env.PARTNER_WHATSAPP_OUTREACH === 'on'
}
export function inviteBody(env: Environment, message: InviteMessage) {
  const url = env.TASKS_ORIGIN + '/bid/' + message.owner + '/' + message.ticket
  return (
    (message.followup
      ? 'في طلب لتحسين عرضك. تقدر تقدّم سعرًا أفضل من الرابط دون التزام.'
      : 'فيه فرصة مطابقة لخدمتك في تولاها. افتحها وقدّم عرضك إذا يناسبك.') +
    '\n' +
    url +
    '\nأو رد «متاح ' +
    message.ticket.slice(0, 8) +
    '» لمراجعة الطلب وتقديم السعر هنا.' +
    '\nرابط خاص بك. لا تشاركه. للإيقاف «أوقف استقبال الطلبات». للدعم «دعم بشري».'
  )
}
export async function deliverInvite(
  env: Environment,
  owner: string,
  invite: Invitation,
  followup: boolean,
) {
  const message: InviteMessage = { providerKey: invite.key, ticket: invite.id, owner, followup }
  try {
    const room = env.CHATS.get(env.CHATS.idFromString(invite.provider))
    const res = await room.fetch(
      new Request('https://chat.internal/invite', { method: 'POST', body: JSON.stringify(message) }),
    )
    return res.status === 201
  } catch {
    return false
  }
}
export const stateCommand =
  /^(?:وش صار|وين وصلنا|وش صار على طلبي|حالة الطلب|وش صار على طلبي|وش صار على الطلب|request status)[.؟? ]*$/iu
export const discountCommand =
  /^(?:اطلب تخفيض(?: للعرض)?|اطلب خصم(?: من العرض)?|request discount)\s*#?(\d+)$/iu
export function reserveInvite(s: Tasks, m: InviteMessage, now: number) {
  const p = s.profile
  if (!p?.active || p.active.key !== m.providerKey || p.active.expires <= now) return false
  const old = p.invitations.find((i) => i.id === m.ticket)
  if (m.followup) {
    if (!old || old.followup) return false
    old.followup = true
  } else {
    if (old || p.invitations.length >= 5) return false
    p.invitations.push({ id: m.ticket, at: now, owner: m.owner })
  }
  return true
}
export function prepareInvites(s: Tasks, now: number, from: string, only?: number) {
  if (s.collection?.invites && !s.collection.matches) return report(s.collection)
  const p = s.collection ?? s.proposal
  const ar = p?.language !== 'en'
  if (
    !p ||
    !p.matches ||
    p.matches.until <= now ||
    !p.matches.list.length ||
    ('until' in p && p.until <= now)
  )
    return ar
      ? 'ما فيه قائمة حديثة للإرسال. اكتب «مين متاح» عشان أتحقق من جديد.'
      : 'No recent matches. Type “Find matches” to check again.'
  const recent = (s.outreach ?? []).filter((t) => now - t < 360 * minute)
  if (recent.length >= 3)
    return ar ? 'وصلت حد ٣ طلبات خلال ٦ ساعات.' : 'Three requests per six hours are allowed.'
  const recipients = only ? p.matches.list.slice(only - 1, only) : p.matches.list
  if (!recipients.length)
    return ar ? 'الرقم خارج القائمة. ما أرسلت الطلب.' : 'That number is not listed. Nothing sent.'
  const invites: Invitation[] = recipients.map((row) => ({
    id: token(),
    name: row.name,
    allowContact: row.allowContact,
    provider: row.id,
    key: row.key,
    state: 'pending',
  }))
  s.outreach = [...recent, now]
  s.recipient = from
  const c = s.collection ?? {
    contacts: p.contacts,
    summary: p.summary,
    language: p.language,
    budget: p.budget,
    budgetSince: p.budgetSince,
    token: token(),
    expires: now + 360 * minute,
    offers: [],
  }
  s.collection = {
    ...c,
    matches: undefined,
    invites: [...(s.collection?.invites ?? []), ...invites],
    checkAt: Math.min(now + 10 * minute, c.expires - 1),
  }
  delete s.proposal
  return invites
}
export function noResponse(c: Collection) {
  return c.language === 'ar'
    ? 'ما وصل عرض خلال ١٠ دقائق لـ«' +
        c.summary +
        '». الطلب باقي مفتوح. اكتب «دور لي جهات» لبدائل من البحث أو «إلغاء الطلب» لإيقافه.'
    : 'No quote after 10 minutes. The request is still open. Type “Find providers” for alternatives or “Cancel request” to close.'
}
