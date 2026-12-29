import { confirmed } from './code-log.js'
// A sign-in code that Tawallaha itself sends to a partner's WhatsApp, in an approved Authentication
// template. Closed unless the host sets both PARTNER_OTP=on and PARTNER_OTP_TEMPLATE; closed, the
// earlier sign-in (the partner sends a ready message) is unchanged. The code is bound to the number
// it went to and to the browser that asked, is kept only as a digest, and works once.
import * as accounts from './accounts.js'
import { networkOn, token } from './network.js'
import { digits, minute } from './tasks.js'
import type { Environment } from './worker.js'

export const otpOn = (env: Environment) =>
  networkOn(env) && env.PARTNER_OTP === 'on' && /^[a-z0-9_]{1,512}$/.test(env.PARTNER_OTP_TEMPLATE ?? '')

export const template = (env: Environment) => ({
  name: env.PARTNER_OTP_TEMPLATE!,
  language: env.PARTNER_OTP_LANGUAGE || 'ar',
})

/**
 * The host names the Cloud API phone number ID that Tawallaha's own number sends from, apart from
 * PHONE_ID. Unnamed or different, no code goes: it would come from a number that is not Tawallaha's.
 */
export const trustedSender = (env: Environment) =>
  /^[1-9]\d{0,31}$/.test(env.PARTNER_OTP_SENDER_ID ?? '') &&
  env.PARTNER_OTP_SENDER_ID === env.PHONE_ID

export const CODE_MINUTES = 10
const FLOW = '__Host-tw_flow'

/** Six digits, every value equally likely. */
function newCode() {
  const draw = new Uint32Array(1)
  do crypto.getRandomValues(draw)
  while (draw[0] >= 4294000000)
  return String(draw[0] % 1000000).padStart(6, '0')
}
const digestOf = (state: string, code: string) => accounts.sha256(state + ':' + code)

export type Challenge = { id: string; expires: number; resendAt: number }
export type Sent =
  /** WhatsApp took the message, now or earlier for the same request. */
  | { sent: Challenge }
  /** It may or may not have gone. */
  | { unconfirmed: Challenge }
  /** Nothing was sent. */
  | { refused: 'resend_wait' | 'send_limit' | 'rate_limited' | 'disabled' }

export async function send(
  env: Environment,
  to: { state: string; phone: string; source: string; form?: accounts.Form; replace?: string },
): Promise<Sent> {
  // Before a code is made: nothing is kept or counted for a send that cannot happen.
  if (!trustedSender(env)) {
    console.error('wa_code_sender_untrusted')
    return { refused: 'disabled' }
  }
  const code = newCode()
  const chat = accounts.chatOf(env, to.phone)
  const digest = await digestOf(to.state, code)
  const now = Date.now()
  const expires = now + CODE_MINUTES * minute
  const resendAt = now + minute
  const issued = await accounts.exchange(env, {
    issue: { chat, phone: to.phone, digest, expires, resendAt, id: token(), form: to.form },
    state: to.state,
    source: to.source,
    replace: to.replace,
  })
  const answer = (await issued.json()) as
    { id: string } | { held: Challenge } | { error: 'resend_wait' | 'send_limit' | 'rate_limited' }
  if ('error' in answer) return { refused: answer.error }
  if ('held' in answer) return { sent: answer.held }
  const challenge = { id: answer.id, expires, resendAt }
  // Sent by the number's own room, which holds the one path to Graph.
  const res = await env.CHATS.get(env.CHATS.idFromString(chat))
    .fetch(
      new Request('https://chat.internal/otp', {
        method: 'POST',
        body: JSON.stringify({
          phone: to.phone, code, expires,
          attempt: await accounts.sha256('attempt/' + challenge.id + '/' + expires),
          ticket: await accounts.sha256(to.state + '/' + challenge.id),
        }),
      }),
    )
    .catch(() => undefined)
  if (res?.status === 204) {
    await accounts.exchange(env, { accept: to.state, digest })
    return { sent: challenge }
  }
  // Kept, so that a code which did arrive still works.
  if (!res || res.status === 202) return { unconfirmed: challenge }
  await accounts.exchange(env, { drop: to.state, digest })
  return { refused: 'disabled' }
}

export type Refused = 'wrong_code' | 'expired' | 'too_many_attempts' | 'other_browser'

/** Spends the code of this browser. A wrong entry counts against it. */
export async function check(env: Environment, state: string, entered: string, id?: string) {
  if (!trustedSender(env)) return { error: 'disabled' as const }
  const res = await accounts.exchange(env, {
    check: state,
    digest: await digestOf(state, entered),
    id,
  })
  if (!res.ok) throw Error('No access')
  const result = (await res.json()) as accounts.Pending | { error: Refused }
  if (!('error' in result)) {
    const attempt = await accounts.sha256('attempt/' + result.id + '/' + result.expires)
    await confirmed(env, attempt).catch(() => console.warn('code_report_unavailable'))
  }
  return result
}

/** Tells the number's room that its owner proved it: what was saved, or the reason it opens nothing. */
export async function verified(
  env: Environment,
  pending: accounts.Pending,
  portal?: { register?: accounts.Registration },
) {
  return env.CHATS.get(env.CHATS.idFromString(pending.chat)).fetch(
    new Request('https://chat.internal/verified', {
      method: 'POST',
      body: JSON.stringify({ phone: pending.phone, form: pending.form, portal }),
    }),
  )
}

// ---- The web page's two steps ----

const secretIn = (req: Request) =>
  req.headers.get('cookie')?.match(new RegExp('(?:^|; )' + FLOW + '=([a-f0-9]{64})(?:;|$)'))?.[1]
const cookie = (secret: string, seconds: number) =>
  `${FLOW}=${secret}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`

const action = (mode: string, fields: string) =>
  `<form method="post" action="/partners/access"><input type="hidden" name="mode" value="${mode}">${fields}</form>`
/** Asking is the button itself: it names what it sends, and only to the number already asked for. */
const another =
  action('resend', '<button class="muted">أرسل رمزًا جديدًا على واتساب</button>') +
  '<small>يمكن طلبه بعد دقيقة من آخر إرسال، ويلغي الرمز السابق.</small>'
const codeBox = action(
  'code',
  '<label>الرمز<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button>تأكيد</button>',
)
// `same-origin`, because a page that sends no referrer posts its own form with `Origin: null`.
const codePage = (status: number, message: string, back: string, forms = codeBox + another) =>
  accounts.view(
    status,
    `<h1>أدخل رمز التحقق</h1><p>${message}</p>${forms}<p><small>لا تعطِ الرمز لأحد. تولاها ما يطلبه منك في مكالمة أو رسالة.</small></p><p>${back}</p>`,
    'same-origin',
  )
const over = (back: string) =>
  accounts.view(400, '<h1>انتهى الرمز</h1><p>ابدأ من صفحة الشركاء من جديد.</p>' + back)
const unavailable = (back: string) =>
  accounts.view(503, '<h1>تعذّر إرسال الرمز</h1><p>حاول بعد دقائق.</p>' + back)

/**
 * A form without the box: the published one, or a portal that was not composed for codes. Nothing
 * is sent, counted or kept; the person chooses here how to go on, and our own page posts it.
 */
function consentPage(
  { phone, email, details }: NonNullable<ReturnType<typeof accounts.request>>,
  origin: string,
) {
  const carried = {
    mode: details ? 'join' : 'login',
    phone,
    ...(email ? { email } : {}),
    ...(details ? { ...details, save: 'yes' } : {}),
  }
  const form = (step: 'code' | 'message', rest: string) =>
    '<form method="post" action="/partners/access">' +
    Object.entries({ step, ...carried })
      .map(([k, v]) => `<input type="hidden" name="${k}" value="${accounts.escaped(v)}">`)
      .join('') +
    rest +
    '</form>'
  return accounts.view(
    200,
    `<h1>وافق على إرسال الرمز</h1><p>ما أرسلنا شيئًا. لإكمال ${details ? 'التسجيل' : 'الدخول'} للرقم المنتهي بـ <bdi>${phone.slice(-4)}</bdi> اختر طريقة.</p>` +
      form(
        'code',
        '<label><input type="checkbox" name="code_consent" value="yes" required> أوافق أن يرسل لي تولاها رمز تحقق على واتساب إلى هذا الرقم.</label><button>أرسل الرمز على واتساب</button>',
      ) +
      form('message', '<button class="muted">أكمل برسالة أرسلها أنا، بلا رمز</button>') +
      `<p>${accounts.goBack(origin)}</p>`,
    'same-origin',
  )
}

export async function begin(env: Environment, form: URLSearchParams, origin: string, ip: string) {
  const asked = accounts.request(form)
  if (!asked) return accounts.rejected(origin)
  // Asked for in so many words, to join and to sign in alike: saving a profile is another consent.
  if (form.get('code_consent') !== 'yes') return consentPage(asked, origin)
  const { phone, ...entered } = asked
  // A new secret each time: the website's form is cross-site, so no earlier cookie comes with it.
  const secret = token() + token()
  const state = await accounts.sha256(secret)
  const sent = await send(env, { state, phone, source: 'web/' + ip, form: entered })
  if ('refused' in sent)
    return sent.refused === 'disabled' ? unavailable(accounts.goBack(origin)) : accounts.limited(origin)
  const number = `<bdi>${phone.slice(-4)}</bdi>`
  const page = codePage(
    200,
    'sent' in sent
      ? `أدخل رمز واتساب للرقم المنتهي بـ ${number}. الرمز صالح ١٠ دقائق.`
      : `ما تأكدنا أن رسالة الرمز وصلت للرقم المنتهي بـ ${number}. إذا وصلك اكتبه هنا، وإلا ابدأ من جديد بعد دقيقة.`,
    accounts.goBack(origin),
  )
  page.headers.set('Set-Cookie', cookie(secret, CODE_MINUTES * 60))
  return page
}

/** Another code from the code page: to the same number, for the same browser. */
export async function resend(env: Environment, req: Request, ip: string) {
  const back = accounts.goBack(accounts.entryOrigins[0])
  const secret = secretIn(req)
  if (!secret) return over(back)
  const state = await accounts.sha256(secret)
  const held = await accounts.peek(env, state)
  if (!held) return over(back)
  const { id, phone, form } = held
  const sent = await send(env, { state, phone, source: 'web/' + ip, form, replace: id })
  if ('refused' in sent) {
    if (sent.refused === 'disabled') return unavailable(back)
    return codePage(
      429,
      sent.refused === 'resend_wait'
        ? 'ما أرسلنا شيئًا: انتظر دقيقة من آخر إرسال. الرمز السابق كما هو.'
        : 'ما أرسلنا شيئًا: بلغت حد الإرسال. إذا وصلك رمز سابق وما انتهى اكتبه هنا.',
      back,
    )
  }
  const number = `<bdi>${phone.slice(-4)}</bdi>`
  const page = codePage(
    200,
    'sent' in sent
      ? `أدخل أحدث رمز واتساب للرقم المنتهي بـ ${number}. الرمز صالح ١٠ دقائق.`
      : `ما تأكدنا أن الرمز الجديد وصل للرقم المنتهي بـ ${number}. إذا وصلك اكتبه هنا؛ الرمز السابق ما عاد يعمل.`,
    back,
  )
  page.headers.set('Set-Cookie', cookie(secret, CODE_MINUTES * 60))
  return page
}

export async function enter(env: Environment, req: Request, form: URLSearchParams) {
  const back = accounts.goBack(accounts.entryOrigins[0])
  const secret = secretIn(req)
  if (!secret) return over(back)
  const entered = digits(form.get('code') ?? '').trim()
  // Not a code at all: ask again without counting it.
  if (!/^\d{6}$/.test(entered)) return codePage(400, 'الرمز ٦ أرقام.', back)
  const pending = await check(env, await accounts.sha256(secret), entered)
  if ('error' in pending && pending.error === 'disabled') return unavailable(back)
  if ('error' in pending)
    return pending.error === 'wrong_code'
      ? codePage(400, 'الرمز غير صحيح.', back)
      : pending.error === 'too_many_attempts'
        ? codePage(400, 'محاولات كثيرة، فهذا الرمز ما عاد يعمل. اطلب رمزًا جديدًا.', back, another)
        : over(back)
  const opened = await verified(env, pending)
  if (!opened.ok)
    return accounts.view(
      403,
      (opened.status === 409
        ? '<h1>هذا الرقم مرتبط بحساب</h1><p>اختر «دخول الشركاء».</p>'
        : '<h1>ما قدرت أفتح الحساب</h1><p>تأكد من البيانات، وإذا سجّلت ببريد فاكتبه، ثم ابدأ من صفحة الشركاء من جديد.</p>') +
        back +
        accounts.portalReturn(env),
    )
  const { path } = (await opened.json()) as { path: string }
  return new Response(null, {
    status: 303,
    headers: {
      Location: env.TASKS_ORIGIN + path,
      'Set-Cookie': cookie('', 0),
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })
}
