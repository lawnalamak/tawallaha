import {collect,subject,type Need} from './discovery.js'
import { randomUUID } from 'node:crypto'
import type { Draft, Offer } from '../shared/model.js'
import type { RecordJob } from './store.js'
import { providers } from './contracts.js'
import { parseIntake } from './intake.js'
import { createJob, apply } from './workflow.js'

export type Thread = {
  need?:Need
  lastId?: string
  messages: { from: 'me' | 'assistant'; text: string }[]
  draft: Draft
  ready?: boolean
  job?: RecordJob
  proposed?: string
}
export const emptyThread = (): Thread => ({ messages: [], draft: {} })
const yes =
  /^(نعم|اي|ايه|ايوه|ابشر|تمام|موافق|اكد|اعتمد|توكل|توكل على الله|تولاها|ارسل|ارسل الطلب|ابدا|دور|ابحث|احجز)$/
const normalize = (s: string) =>
  s
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ً-ْ،.!؟]/g, '')
    .replace(/\s+/g, ' ')
const name = (o: Offer) => providers.find((p) => p.id === o.providerId)!.name
const cost = (o: Offer) => o.price + ' ريال ' + (o.kind === 'visit' ? 'للكشف فقط' : 'إجمالي')
const ordinal = ['الأول', 'الثاني', 'الثالث']

// These are fixed fictional providers. The sandbox has no transport or payment credentials.
function demoSearch(draft: Draft, now: Date) {
  const ids = providers.filter((p) => p.category === draft.category).map((p) => p.id)
  const job = createJob(draft, now, ids)
  const ac = draft.category === 'ac'
  const prices = ac ? [120, 80] : draft.category === 'tow' ? [150, 125] : [80, 65]
  const terms = ac
    ? ['تُخصم من الإصلاح', 'لا تُخصم من الإصلاح']
    : draft.category === 'tow'
      ? ['يشمل النقل بين الحيين', 'يشمل النقل بين الحيين']
      : ['شامل التوصيل', 'استلام من المطبعة']
  for (const [i, price] of prices.entries()) {
    apply(
      job,
      {
        key: randomUUID(),
        actor: ids[i],
        action: 'offer',
        price,
        kind: ac ? 'visit' : 'total',
        slot: draft.when!,
        terms: terms[i],
      },
      now,
    )
  }
  apply(job, { key: randomUUID(), actor: ids[2], action: 'decline' }, now)
  return job
}
function compare(job: RecordJob) {
  const offers = job.offers.filter((o) => o.state === 'active')
  const cheapest = offers.reduce((a, b) => (a.price <= b.price ? a : b))
  const isVisit = cheapest.kind === 'visit'
  const summary = offers
    .map((o, i) => ordinal[i] + ' · ' + name(o) + '، ' + cost(o) + '، ' + o.terms + '.')
    .join('\n')
  const over = job.draft.budget != null && cheapest.price > job.draft.budget
  return (
    'في المحاكاة، ' +
    name(cheapest) +
    ' أقل ' +
    (isVisit ? 'رسوم كشف' : 'سعر') +
    ' بـ' +
    cheapest.price +
    ' ريال. ' +
    (over ? 'كل العروض فوق ميزانيتك. ' : '') +
    'الموعد المقترح ' +
    cheapest.slot +
    '.\n' +
    summary +
    (isVisit ? '\nتكلفة الإصلاح غير معروفة.' : '') +
    '\nإذا ناسبك عرض قل لي اسمه أو ترتيبه.'
  )
}
function pick(text: string, offers: Offer[]) {
  if (/لا |ما ابي|مو |غير |ولا|او |الغ/.test(text)) return
  const found = offers.filter(
    (o, i) =>
      text.includes(normalize(name(o))) ||
      text.includes(normalize(ordinal[i])) ||
      text === String(i + 1) ||
      text === ['١', '٢'][i] ||
      text.includes(String(o.price)),
  )
  if (found.length === 1) return found[0]
  if (!found.length && text.includes('ارخص'))
    return offers.reduce((a, b) => (a.price <= b.price ? a : b))
}

export function respond(session: Thread, message: string, now: Date, demoOffers=true) {
  const text = normalize(message)
  const reply = (s: string) => {
    session.messages.push({ from: 'assistant', text: s })
    return session
  }
  if (/^(طلب جديد|ابدا من جديد|بدا من جديد|من جديد)$/.test(text)) {
    Object.assign(session, emptyThread(), { need:undefined,job: undefined, ready: false, proposed: undefined })
    return reply('أبشر، وش تحتاج؟')
  }
  session.messages.push({ from: 'me', text: message })
  const cancel =
    /^(الغاء|الغي|الغ|الغ الطلب|الغي الطلب|خلاص الغ|وقف)$/.test(text) ||
    (text === 'لا' && (session.ready || !!session.proposed))
  const fresh=parseIntake(message,{},now)
  const topic=subject(message)
  if(fresh.danger){session.proposed=undefined;session.ready=false;return reply(fresh.danger)}
  if(!cancel && (topic || (session.need&&!fresh.draft.category) || (!session.job&&!session.draft.category&&!fresh.draft.category))){
    const prior=session.need?.answered&&/^(ابي|ابغى|احتاج|دور لي|ابحث عن)/.test(text)&&!topic?undefined:session.need
    const result=collect(message,prior)
    session.need=result.need
    session.draft={};session.ready=false;session.proposed=undefined;session.job=undefined
    return reply(result.reply)
  }
  session.need=undefined
  const prev = session.draft
  const job = session.job
  if ((!job || job.status === 'cancelled') && (!session.ready || !yes.test(text)) && !cancel) {
    const result = parseIntake(message, prev, now)
    session.draft = result.draft
    session.ready = !result.question && !result.danger
    if (result.danger) return reply(result.danger)
    if (result.question) {
      const unknown = !result.draft.category && result.question.startsWith('وش الخدمة')
      return reply(
        unknown
          ? 'وش تحتاج بالضبط؟ اكتب لي المشكلة بطريقتك والحي إذا تعرفه. التجربة حاليًا تفهم التكييف والطباعة والسطحات.'
          : result.question,
      )
    }
    const d = result.draft
    if(!demoOffers)return reply(result.summary+'\nما عندي مزوّد مرتبط حاليًا. ما أرسلت طلبك ولا حجزت موعدًا.')
    const ask =
      d.category === 'ac'
        ? 'بسأل عن رسوم الكشف وهل تُخصم من الإصلاح.'
        : d.category === 'print'
          ? 'بسأل عن السعر والتوصيل.'
          : 'بسأل عن إجمالي النقل.'
    return reply(
      result.summary + '. ' + ask + '\nأرسل التفاصيل لثلاث جهات تجريبية؟ رقمك وميزانيتك ما تنرسل لهم.',
    )
  }
  if (cancel) {
    if (text === 'لا' && session.proposed) {
      session.proposed = undefined
      return reply('ما أكدت الموعد. العروض باقية إذا حبيت تغيّر اختيارك.')
    }
    if (job && job.status !== 'cancelled')
      apply(job, { actor: 'customer', key: randomUUID(), action: 'cancel' }, now)
    session.ready = false
    session.draft = {}
    session.job = undefined
    session.proposed = undefined
    return reply('أوقفت الطلب. تقدر تكتب لي احتياجك من جديد.')
  }
  if (!job) {
    if(!demoOffers)return reply('ما فيه مزوّد متصل حاليًا. ما تم الإرسال.')
    session.job = demoSearch(prev, now)
    session.ready = false
    return reply(compare(session.job))
  }
  const safety = parseIntake(message, {}, now).danger
  if (safety) {
    session.proposed = undefined
    return reply(safety)
  }
  if (job.status === 'confirmed') return reply('سبق تأكيد الموعد في المحاكاة فقط. ما فيه حجز حقيقي.')
  if (job.offers.some((o) => o.expiresAt && Date.parse(o.expiresAt) <= now.getTime())) {
    session.job = undefined
    session.draft = {}
    session.proposed = undefined
    return reply('انتهت مدة العروض. اكتب احتياجك والموعد الجديد عشان أبحث لك مرة ثانية.')
  }
  const offers = job.offers.filter((o) => o.state === 'active')
  const selected = offers.find((o) => o.id === session.proposed)
  if (selected && yes.test(text)) {
    apply(job, { actor: 'customer', key: randomUUID(), action: 'select', offerId: selected.id }, now)
    apply(
      job,
      { actor: selected.providerId, key: randomUUID(), action: 'confirm', offerId: selected.id },
      now,
    )
    session.proposed = undefined
    return reply(
      'تأكيد تجريبي من ' +
        name(selected) +
        ' · ' +
        selected.slot +
        ' · ' +
        cost(selected) +
        '.\nما تم حجز فعلي أو مشاركة رقمك.',
    )
  }
  session.proposed = undefined
  const offer = pick(text, offers)
  if (!offer) return reply('ما اعتمدت أي موعد.\n' + compare(job))
  if (/فاوض|خصم|خفض|نزل/.test(text)) {
    if (job.offers.some((o) => o.state === 'superseded'))
      return reply('جرّبت التفاوض مرة.\n' + compare(job))
    apply(job, { actor: 'customer', key: randomUUID(), action: 'negotiate', offerId: offer.id }, now)
    const { slot, terms, kind, price } = offer
    apply(
      job,
      {
        actor: offer.providerId,
        key: randomUUID(),
        action: 'offer',
        slot,
        terms,
        kind,
        price: price - 5,
      },
      now,
    )
    return reply('تغيّر عرض ' + name(offer) + ' في المحاكاة.\n' + compare(job))
  }
  session.proposed = offer.id
  return reply(
    name(offer) +
      ' · ' +
      offer.slot +
      ' · ' +
      cost(offer) +
      ' · ' +
      offer.terms +
      '.' +
      (offer.kind === 'visit' ? ' الإصلاح يحتاج موافقة مستقلة.' : '') +
      '\nأؤكد الموعد التجريبي؟',
  )
}
