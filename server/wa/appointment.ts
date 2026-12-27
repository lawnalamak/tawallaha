import { digits, minute, type Collection, type Offer, type Tasks } from './tasks.js'
import { eta } from './availability.js'
import { stateCommand, token, type Invitation } from './network.js'
import type { Environment } from './worker.js'

type Stage = 'review' | 'waiting' | 'confirmed' | 'working' | 'reported' | 'complete' | 'disputed'
export interface Appointment {
  stage: Stage
  ticket: string
  code: string
  next?: number
}
type Event = 'confirm' | 'decline' | 'start' | 'finish'
export type Signal = {
  owner: string
  ticket: string
  providerKey: string
  code: string
  message: string
  close?: boolean
}
export type Reply = { provider: string; providerKey: string; ticket: string; code: string; event: Event }
const stages: Record<Stage, [string, string]> = {
  review: ['بانتظار اعتمادك. ما أرسلت للمزوّد بعد.', 'Waiting for your approval. Nothing sent yet.'],
  waiting: ['بانتظار رد المزوّد على الموعد.', 'Waiting for the provider to confirm.'],
  confirmed: [
    'أكّد المزوّد الموعد. نسّق تفاصيل الوصول معه قبل الزيارة.',
    'Provider confirmed the slot. Coordinate access before the visit.',
  ],
  working: ['أبلغ المزوّد أنه بدأ العمل.', 'Provider reported starting work.'],
  reported: [
    'أبلغ المزوّد بانتهاء العمل. هل تم كل شيء؟',
    'Provider reported finishing. Is everything done?',
  ],
  complete: ['أكدت اكتمال الخدمة.', 'You confirmed completion.'],
  disputed: [
    'سجّلت اعتراضك على التنفيذ. للدعم راسل satrinstore@gmail.com',
    'You disputed completion. Contact satrinstore@gmail.com for support.',
  ],
}
function detail(o: Offer, ar: boolean) {
  const label = o.kind === 'visit' ? (ar ? 'كشف فقط' : 'Visit only') : ar ? 'السعر الكامل' : 'Total'
  return o.name + ' · ' + label + ' ' + o.price + ' ' + o.currency + ' · ' + o.slot
}
export function appointmentStatus(c: Collection) {
  const a = c.appointment!
  const ar = c.language === 'ar'
  const offer = c.offers.find((o) => o.nonce === a.ticket)!
  const info = [stages[a.stage][ar ? 0 : 1], detail(offer, ar)]
  if (a.stage === 'review')
    info.push(
      ar
        ? 'إذا يناسبك اكتب «أكد الموعد» خلال ٥ دقائق لأطلب موافقته. ما فيه دفع أو مشاركة لرقمك. للتراجع «تراجع».'
        : 'Type “Confirm appointment” within 5 min to ask the provider. No payment or number sharing. Or “Go back”.',
    )
  if (['confirmed', 'working', 'reported'].includes(a.stage)) {
    if (offer.contact) info.push('https://wa.me/' + offer.contact)
    info.push(
      ar
        ? 'إذا خلصت الخدمة اكتب «تم التنفيذ»، وإذا فيه مشكلة «عندي اعتراض».'
        : 'Reply “Service done” or “Dispute”.',
    )
  }
  if (a.stage === 'waiting')
    info.push(ar ? 'بنبّهك عند الرد أو بعد ١٠ دقائق.' : 'I’ll update you on reply or in 10 minutes.')
  if (a.stage !== 'complete')
    info.push(ar ? 'لإغلاق المتابعة «إلغاء الطلب».' : 'Type “Cancel request” to close tracking.')
  else
    info.push(
      ar ? 'لإنهاء المتابعة ومسح الطلب اكتب «إغلاق الطلب».' : 'Type “Close link” to clear this request.',
    )
  return info.join('\n')
}
function selectNumber(raw: string) {
  const m = raw.match(
    /^(?:(?:[أا]عتمد|اختر|اختار|[اأ]بي|احجز|توكل على الله مع|خلنا مع|خلك مع)(?: لي)?(?: العرض)?|(?:choose|pick|select|book)(?: quote)?)\s+#?(?:رقم )?([1-8]|الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|first|second|third)$/iu,
  )
  if (!m) return
  const w = m[1].replace('الأول', 'الاول').toLowerCase()
  return (
    Number(w) ||
    ['first', 'second', 'third'].indexOf(w) + 1 ||
    ['الاول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن'].indexOf(w) + 1
  )
}
export type Decision = {
  text: string
  signal?: { inv: Invitation; code: string; message: string; close?: boolean }
}
export function customerStep(
  c: Collection,
  text: string,
  now: number,
  /** False while providers may not be messaged: nothing is selected or sent for their approval. */
  outreach = true,
): Decision | undefined {
  const raw = digits(text)
    .trim()
    .replace(/[.!]+$/u, '')
  const ar = c.language === 'ar'
  const say = (a: string, b: string) => ({ text: ar ? a : b })
  const id = selectNumber(raw)
  const a = c.appointment
  const approve = /^(?:[أا]كّ?د (?:لي )?الموعد|[أا]عتمد الموعد|confirm appointment)$/iu.test(raw)
  if (id && (!a || a.stage === 'review')) {
    const o = c.offers[id - 1]
    if (!o || o.withdrawn) return say('العرض غير متاح. اكتب «عروضي».', 'Unavailable. Type “My quotes”.')
    if (!outreach)
      return say(
        'هذا العرض للمقارنة فقط. تنسيق الموعد عبر واتساب متوقف حاليًا.',
        'Comparison only. Appointment coordination over WhatsApp is off.',
      )
    if (!o.coordinate || !o.contact || !c.invites?.some((i) => i.id === o.nonce))
      return say(
        'هذا العرض للمقارنة فقط. المزوّد ما فعّل تنسيق الموعد عبر تولاها.',
        'Comparison only. Provider coordination is unavailable.',
      )
    if ((eta(o) ?? Infinity) <= now)
      return say(
        'مر وقت الوصول المذكور. اطلب موعدًا جديدًا.',
        'Arrival estimate has elapsed. Ask for a new time.',
      )
    c.appointment = {
      stage: 'review',
      ticket: o.nonce,
      code: token().slice(0, 8),
      next: Math.min(c.expires, now + 5 * minute),
    }
    delete c.notifyAt
    return { text: appointmentStatus(c) }
  }
  if (!a)
    return approve
      ? say('اختر عرضًا أولًا، مثل «اعتمد الثاني».', 'Choose a quote first, e.g. “Pick 2”.')
      : undefined
  const inv = c.invites!.find((i) => i.id === a.ticket)!
  const o = c.offers.find((x) => x.nonce === a.ticket)!
  if (a.stage === 'review' && /^(?:تراجع|go back)$/iu.test(raw)) {
    delete c.appointment
    return say('تراجعت عن الاختيار. ما أرسلت للمزوّد.', 'Selection cleared. Nothing sent.')
  }
  if (approve && a.stage === 'review') {
    if (!outreach) {
      delete c.appointment
      return say(
        'ما أرسلت للمزوّد، تنسيق الموعد عبر واتساب متوقف حاليًا.',
        'Nothing sent. Appointment coordination over WhatsApp is off.',
      )
    }
    if (
      (a.next ?? 0) <= now ||
      c.expires <= now + minute ||
      (eta(o) ?? Infinity) <= now ||
      o.withdrawn
    ) {
      delete c.appointment
      return say(
        'انتهت المهلة. راجع «عروضي» قبل اختيار موعد.',
        'Expired. Review “My quotes” before selecting.',
      )
    }
    a.stage = 'waiting'
    a.next = Math.min(now + 10 * minute, c.expires - 1000, eta(o) ?? Infinity)
    const message = [
      'طلب تأكيد موعد · ' + a.code,
      c.summary,
      detail(o, true),
      'للموافقة على نفس السعر والموعد اكتب «أوافق ' +
        a.code +
        '» أو «أعتذر ' +
        a.code +
        '». انتظر تنسيق الوصول قبل التحرك.',
    ].join('\n')
    return { text: appointmentStatus(c), signal: { inv, code: a.code, message } }
  }
  if (
    /^(?:تم التنفيذ|تمت الخدمة|خلصت الخدمة|service done|service completed|عندي اعتراض|اعتراض|dispute)$/iu.test(
      raw,
    )
  ) {
    if (['confirmed', 'working', 'reported'].includes(a.stage)) {
      a.stage = /اعتراض|dispute/iu.test(raw) ? 'disputed' : 'complete'
      delete a.next
      return {
        text: appointmentStatus(c),
        signal: {
          inv,
          code: a.code,
          message:
            'متابعة ' +
            a.code +
            ' · ' +
            (a.stage === 'complete'
              ? 'أكد العميل اكتمال الخدمة.'
              : 'أبلغ العميل عن مشكلة في التنفيذ. راجع الاتفاق معه.'),
          close: true,
        },
      }
    }
    return { text: appointmentStatus(c) }
  }
  if (
    approve ||
    id ||
    stateCommand.test(text) ||
    /^(?:وش صار على الموعد|عروضي|طلباتي|قارن العروض|وش وصل|my quotes|compare quotes|appointment status)[؟?]?$/iu.test(
      raw,
    )
  )
    return { text: appointmentStatus(c) }
}
export function cancelSignal(c?: Collection) {
  const a = c?.appointment
  if (!c || !a || ['review', 'complete', 'disputed'].includes(a.stage)) return
  const inv = c.invites?.find((i) => i.id === a.ticket)
  if (inv)
    return {
      inv,
      code: a.code,
      message: 'أغلق العميل متابعة الطلب ' + a.code + '. لا تبدأ العمل دون اتفاق مباشر.',
      close: true,
    }
}
export function providerCommand(s: Tasks, text: string) {
  const match = text
    .trim()
    .match(/^(أوافق|اوافق|أعتذر|اعتذر|بدأت|بدات|انتهيت|confirm|decline|start|finish)\s+([a-f\d]{8})$/iu)
  if (!match) return
  const event: Event = /^(أوافق|اوافق|confirm)$/iu.test(match[1])
    ? 'confirm'
    : /^(أعتذر|اعتذر|decline)$/iu.test(match[1])
      ? 'decline'
      : /^(بدأت|بدات|start)$/iu.test(match[1])
        ? 'start'
        : 'finish'
  const code = match[2].toLowerCase()
  const p = s.profile
  const invitation = p?.invitations.find((i) => i.code === code && !i.closed)
  return { event, code, invitation }
}
export function recordReply(c: Collection, r: Reply, now: number) {
  const a = c.appointment
  if (
    !a ||
    a.code !== r.code ||
    a.ticket !== r.ticket ||
    c.expires <= now ||
    !c.invites?.some((i) => i.id === r.ticket && i.provider === r.provider && i.key === r.providerKey)
  )
    return
  const o = c.offers.find((x) => x.nonce === a.ticket)!
  if (a.stage === 'waiting' && (a.next ?? 0) <= now) return
  if (r.event === 'decline' && ['waiting', 'confirmed'].includes(a.stage)) {
    o.withdrawn = true
    delete c.appointment
    c.update =
      c.language === 'ar'
        ? 'اعتذر ' + o.name + ' عن الموعد. لم نعتمد بديلًا دون إذنك.'
        : o.name + ' declined. No replacement selected.'
  } else if (r.event === 'confirm' && a.stage === 'waiting') {
    a.stage = 'confirmed'
    a.next = Math.min(c.expires - 1000, Math.max(now + minute, eta(o) ?? now + 30 * minute))
  } else if (r.event === 'start' && a.stage === 'confirmed') {
    a.stage = 'working'
    delete a.next
  } else if (r.event === 'finish' && a.stage === 'working') {
    a.stage = 'reported'
    delete a.next
  } else return
  c.notifyAt = now + 100
  if (r.event === 'confirm')
    return 'سُجّل تأكيدك. بعد التنسيق مع العميل، اكتب «بدأت ' + a.code + '» عند بدء التنفيذ.'
  if (r.event === 'start') return 'سُجّل بدء العمل. اكتب «انتهيت ' + a.code + '» عند الانتهاء.'
  return r.event === 'finish' ? 'سُجّل انتهاء العمل بانتظار مراجعة العميل.' : 'سُجّل اعتذارك عن الموعد.'
}
export function appointmentTimer(c: Collection, now: number) {
  const a = c.appointment
  if (!a || !a.next || a.next > now) return
  delete a.next
  const ar = c.language === 'ar'
  if (a.stage === 'confirmed')
    return ar
      ? 'متابعة الموعد · هل بدأ التنفيذ؟ إذا فيه مشكلة اكتب «عندي اعتراض».'
      : 'Did the work start? Reply “Dispute” if there is a problem.'
  if (a.stage === 'review' || a.stage === 'waiting') {
    delete c.appointment
    if (a.stage === 'review')
      return ar
        ? 'انتهت مهلة الاختيار دون إرسال. اكتب «عروضي» للمراجعة.'
        : 'Selection expired without sending. Type “My quotes”.'
    c.offers.find((o) => o.nonce === a.ticket)!.withdrawn = true
    return ar
      ? 'ما تأكد الموعد في المهلة. اكتب «عروضي» لاختيار بديل.'
      : 'Provider did not confirm in time. Type “My quotes” for alternatives.'
  }
}
export async function sendSignal(
  env: Environment,
  owner: string,
  signal: NonNullable<Decision['signal']>,
) {
  try {
    const { inv, code, message, close } = signal
    const room = env.CHATS.get(env.CHATS.idFromString(inv.provider))
    const data: Signal = { owner, ticket: inv.id, providerKey: inv.key, code, message, close }
    return (
      await room.fetch(
        new Request('https://chat.internal/coordinate', { method: 'POST', body: JSON.stringify(data) }),
      )
    ).ok
  } catch {
    return false
  }
}
