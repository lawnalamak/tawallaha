/**
 * A refusal in everyday wording (Saudi, Egyptian, Syrian, Jordanian, Sudanese): does it end the
 * open request, turn down a quote, or change a term? Nothing is closed from such wording alone. The
 * customer is asked, and only the yes that follows closes the request the question named.
 */
import { fold } from '../intelligence/quality/target.js'
import { closesRequest, commandLanguage, lateNotice } from './quotes.js'
import { minute, openedAt, predates, type CloseAsk, type Tasks } from './tasks.js'

export type Refusal = { kind: 'close' | 'keep' | 'offer' | 'change'; about: string[] }

// All patterns are written in folded letters: ا for أ إ آ, ه for ة, ي for ى
const word = (alternatives: string) => new RegExp(`(?<= )(?:${alternatives})(?= )`, 'g')
const negation =
  'ما عاد(?:ش)?|ما عدت(?:ش)?|ماعاد(?:ش)?|معاد(?:ش)?|ما بقيت|ما بقا|مابقي|مبقتش|ما بقتش|معنتش|ما عنتش|ماني|مانيش|موب|ما|مو|مش|مب'
const want =
  '(?:ابي|ابغي|ابغا|نبي|نبغي|نبغا|ودي|اريد|بدي|بدنا|عايز|عاوز|عايزه|عاوزه|عايزين|عاوزين|داير|دايره|دايرين|محتاج|محتاجه|محتاجين)'
const object = '(?:اه|وه|يه|ها|هو|هم|ه|و|ك)?ش?(?: (?:ياه|ياها|اياه|اياها))?'
const ending = '(?:هولي|يهو|يها|يه|ولي|لي|هو|وه|ها|هم|وا|ه|و|ي)?'
const cancelVerb = `[اتني]?(?:لغ|كنسل)ي?${ending}`
// «سكر» alone is sugar: these verbs need an object
const closeVerb = `[ات]?(?:سكر|قفل|شيل|وقف)(?:(?:وه|وها|لي|ها|ه|و)|(?= (?:ال)?(?:طلب|طلبي|رابط)))`
const requestWord = '(?:ال|هال)?(?:طلب(?:ي|ك)?|رابط|لينك|لنك|اوردر|وردر|خدمه|موضوع|عروض)'

const question =
  /^ (?:كيف|كيفيه|ازاي|ازي|شلون|لو(?! سمحت| تكرمت)|اذا|متي|امتي|ليش|ليه|هل|وش يصير|ايش يصير|شو (?:بيصير|بصير)) /
const vocative = word('يا [^ |]+')
const negatedCancel = word(
  `(?:لا|ما|مش|مو|مب|موب) (?:(?:قلت(?: لك)?|${want}) )?(?:${cancelVerb}|${closeVerb}|(?:ال)?الغاء)|(?:ما ?|م)?ت(?:لغي?|كنسل)(?:ه|هو|يهو)?ش`,
)
const refusals = [
  // Changed their mind, or see no need
  word('بطلت|بطلنا|هونت|هونا|غيرت رايي|غيرنا راينا|صرفت نظر|صرفنا نظر|تراجعت'),
  word(
    '(?:مو|مش|ما|مب) ?(?:لازم|ضروري)(?:ه|ها|ني)?|(?:ما ?في|مفيش|ما فيه|مالوش|ملوش|ماله|ما له|ما ليه|ما ليهو|ما عاد (?:له|في)) (?:داعي|لزوم|لازمه)|بلاش|بلاها|فكك (?:منه|منها)',
  ),
  word(`(?:(?:${negation}) ?${want}|مابي|مبي|مابغي|مابغا|(?:ما ?)?بديش)${object}`),
  word('(?:ال)?الغاء'),
  word(`(?:(?:${want}|ممكن|ريت|تقدر) )?(?:${cancelVerb}|${closeVerb})`),
]
const changed = word(
  `و?(?:خل|خلي|خله|خلها|خليه|خليها|خلوها|خلينا|بدل|بدال|غير|غيره|غيرها|عدل|عدله|عدلها|اجل|اجله|بعدين|لكن|${want}${object})`,
)
const aboutOffer = word(
  '(?:ال|هال)?(?:عرض|عرضين|سعر|اسعار|مبلغ|محل|مزود)(?:ه|ها|هم)?|هالعروض|عروضهم|غالي|غاليه|ال(?:اول|ثاني|تاني|ثالث|تالت|رابع|خامس)|رقم|[0-9٠-٩]+',
)
const aboutRequest = word(requestWord)
const filler = new Set(
  (
    '| و خلاص خلص خلاصه الحين دحين دلوقتي هلق هلا هسي هسه هسع بس تاني ثاني شكرا مشكور تسلم يعطيك العافيه ' +
    'لو سمحت من فضلك تكرم تكرمت والله معليش معلش اسف لا اه ايوه ايوا ايه اي نعم يلا طيب اوكي تمام كده ' +
    'كدا هيك كذا دا ده دي هذا هذي هذه هاد هاي هادا هدا داك ذا انا احنا نحن حقي تبعي بتاعي بتاعتي حقتي ' +
    'كله كلها خالص ابدا نهائي نهائيا بالمره عاد عليه معاك منك منه منها كمان برضه برضو يعني لي ياه عنه'
  ).split(' '),
)

/** Words separated by single spaces, with « | » between clauses so nothing is read across one. */
const spaced = (text: string) =>
  ' ' +
  fold(text)
    .replace(/(\p{L})\1{2,}/gu, '$1')
    .split(/[.,،؛;!?؟۔\n]+/u)
    .map((clause) =>
      clause
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean)
    .join(' | ') +
  ' '
const bare = (w: string) => w.replace(/^(?:و|ف|ب)?(?:ال|لل)/, '')

export function readRefusal(text: string): Refusal | undefined {
  let rest = spaced(text)
  if (question.test(rest)) return
  rest = rest.replace(vocative, '')
  const take = (pattern: RegExp) => {
    let found = false
    rest = rest.replace(pattern, () => ((found = true), ''))
    rest = rest.replace(/ {2,}/g, ' ')
    return found
  }
  const keep = take(negatedCancel)
  const refused = refusals.map(take).includes(true)
  if (!keep && !refused) return
  const change = take(changed)
  const offer = take(aboutOffer)
  const request = take(aboutRequest)
  const about = rest
    .split(' ')
    .filter((w) => w && !filler.has(w))
    .map(bare)
  const kind = !refused ? 'keep' : change ? 'change' : offer && !request ? 'offer' : 'close'
  return { kind, about }
}

const said = (text: string) =>
  spaced(text)
    .replace(vocative, '')
    .replace(word('خلاص|خلص|لو سمحت|شكرا|والله|طيب|\\|'), '')
    .replace(/ {2,}/g, ' ')
    .trim()
const yes = new RegExp(
  `^(?:(?:نعم|ايه|اي|ايوه|ايوا|اه|اكيد|بالتاكيد|yes)(?: (?:نعم|ايه|ايوه|اه))?(?: (?:${cancelVerb}|${closeVerb}|(?:ال)?الغاء|اكد)(?: (?:الطلب|طلبي|الرابط|الالغاء))?)?|(?:${cancelVerb}|${closeVerb})(?: (?:الطلب|طلبي|الرابط))?|(?:اكد|تاكيد) (?:ال)?الغاء)$`,
)
export const isYes = (text: string) => !/[?؟]/.test(text) && yes.test(said(text))
export const isNo = (text: string) =>
  /^(?:(?:لا|لاء|no)(?: (?:لا|خله|خليه|خلها|خليها|ما ابي|ما ابغي|مش عايز|ما بدي|ما داير|الطلب|باقي))*|(?:خله|خليه)(?: (?:مفتوح|باقي|الطلب))*)$/.test(
    said(text),
  )

// The head of a goal names the thing; what follows a preposition only describes it
function head(goal: string) {
  const all = spaced(goal)
    .split(' ')
    .filter((w) => w && w !== '|')
  const cut = all.findIndex((w, i) => i > 0 && /^(?:(?:في|من|الي|علي)$|بال|لل)/.test(w))
  return (cut < 0 ? all : all.slice(0, cut)).map(bare)
}
/** True when two descriptions name the same need: «صيانة مكيف» and «صيانة مكيف في الرياض». */
export function sameNeed(a: string, b: string) {
  const [x, y] = [head(a), head(b)]
  const within = (some: string[], all: string[]) => some.length > 0 && some.every((w) => all.includes(w))
  return within(x, y) || within(y, x)
}

/** The request and its version: a reused token or label does not make it the same request. */
export function requestId(s: Tasks) {
  const id = s.collection?.token ?? (s.proposal && 'draft:' + (s.proposal.rev ?? s.proposal.until))
  return id && id + '@' + openedAt(s)
}
/** Meta's time of a message is in whole seconds. */
const sentBefore = (stamp: number, at: number) => stamp < Math.floor(at / 1000)
const live = (ask: CloseAsk, stamp: number, now: number) =>
  ask.until > now && !sentBefore(stamp, ask.at) && (ask.stamp === undefined || stamp > ask.stamp)

/** A close command not known to be newer than the open request leaves it open. */
export const staleClose = (s: Tasks, text: string, stamp: number) =>
  closesRequest(text) && predates(s, stamp)

export const confirmsClose = (
  s: Tasks,
  ask: CloseAsk | undefined,
  text: string,
  stamp: number,
  now: number,
) => !!ask && !ask.done && live(ask, stamp, now) && ask.request === requestId(s) && isYes(text)

const copy = {
  closedBefore: 'أغلقت هذا الطلب قبل، وما فيه شي إضافي.',
  gone: 'سؤالي كان عن طلب ما عاد هو المفتوح الآن، فما أغلقت شي.',
  kept: 'تمام، طلبك باقي مفتوح وما ألغيته. للإلغاء اكتب «إلغاء الطلب».',
  offer:
    'ما ألغيت طلبك، هو باقي مفتوح، وما أقبل أي عرض بدون إذنك. للمقارنة اكتب «عروضي»، ولإلغاء الطلب كله «إلغاء الطلب».',
  step: 'تقصد التراجع عن اختيار الموعد، أو إلغاء الطلب كله؟ اكتب «تراجع» أو «إلغاء الطلب».',
}

export type Talk = { answer: string } | { close: true }

/**
 * `asked` is the question the previous message left, and it can only be answered now. `others` are
 * the needs saved in the chat. Returns nothing when the message belongs to the conversation.
 */
export function cancelTalk(
  s: Tasks,
  asked: CloseAsk | undefined,
  text: string,
  stamp: number,
  now: number,
  others: string[] = [],
): Talk | undefined {
  // quoteCommand reads the exact commands, late ones included
  if (closesRequest(text)) return
  const id = requestId(s)
  if (asked && !asked.done && asked.until > now && !live(asked, stamp, now) && isYes(text))
    return { answer: lateNotice('close', commandLanguage(s, text)) }
  if (asked && live(asked, stamp, now)) {
    if (isYes(text)) {
      if (asked.done) return id ? undefined : { answer: copy.closedBefore }
      if (asked.request !== id) return { answer: copy.gone }
      s.closeAsk = { ...asked, done: true }
      return { close: true }
    }
    if (!asked.done && asked.request === id && isNo(text)) return { answer: copy.kept }
  }
  const summary = (s.collection ?? s.proposal)?.summary
  const refusal = readRefusal(text)
  if (!id || !summary || !refusal || refusal.kind === 'change') return
  if (refusal.kind === 'offer') return s.collection ? { answer: copy.offer } : undefined
  // A word the open request does not use points at something else
  if (!refusal.about.every((w) => head(summary).includes(w))) return
  if (refusal.kind === 'keep') return { answer: copy.kept }
  if (predates(s, stamp)) return { answer: lateNotice('close', commandLanguage(s, text)) }
  const stage = s.collection?.appointment?.stage
  if (stage === 'review') return { answer: copy.step }
  s.closeAsk = { request: id, at: now, stamp, until: now + 10 * minute }
  const rest = refusal.about.length ? [] : others.filter((goal) => !sameNeed(goal, summary)).slice(-3)
  if (rest.length)
    return {
      answer:
        'تقصد أي طلب؟ رد «نعم» لإلغاء طلب العروض «' +
        summary +
        '»، أو اكتب «ألغ» واسم الطلب الثاني: ' +
        rest.map((goal) => '«' + goal + '»').join('، ') +
        '.',
    }
  const also =
    stage && !['complete', 'disputed'].includes(stage)
      ? ' ومتابعة الموعد'
      : s.collection?.offers.length
        ? ' وعروضه'
        : ''
  return {
    answer: 'تقصد إلغاء طلب «' + summary + '»' + also + '؟ رد «نعم» للإلغاء، أو «لا» ويبقى مفتوح.',
  }
}
