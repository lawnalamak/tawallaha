/**
 * Which request the customer's words point at. The model proposes what to cancel; a cancel is
 * applied only when the message supports that choice, otherwise the customer is asked.
 */
import { plain } from './cancellation.js'

type Request = { id: string; goal: string }

const fold = (text: string) =>
  plain(text)
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')

// Patterns below are written in folded letters
const arabicVerb = '(?:[تا]?لغ[ي]?(?:ه|ها|هم|لي|وا)?|ت?كنسل(?:ه|ها|ي|وا)?|ت?شيل(?:ه|ها|ي|وا)?)'
const stop = '(?:و?قف(?:ه|ها|وا)?|اوقف(?:ه|ها|وا)?|لا (?:ت?رسل|تجيب|تدور|تبحث)(?:ه|ها|وا|لي)?)'
const want = '(?:ابي|ابغي|ابغا|نبي|عايز|بدي)(?:ه|ها)?'
const verb = new RegExp(
  `(?<![\\p{L}])(?:و|ف)?(?:${arabicVerb}|${stop}|(?:ال)?الغاء|بطلت|ما عاد ${want}|ما ${want}|مو (?:لازم|محتاج)(?:ه|ها)?)(?![\\p{L}])` +
    `|\\b(?:cancel|remove|drop|forget)\\b|\\b(?:don't|do not|no longer) (?:need|want)\\b`,
  'gu',
)
const negated = new RegExp(
  `(?:(?<![\\p{L}])(?:لا|ما|لم|لن)(?: (?:ابي|ابغي|ابغا|اريد|ودي))?|\\b(?:don't|do not|not|never|won't)(?: want to| need to)?)\\s+(?:(?:و)?(?:${arabicVerb}|الغاء)(?![\\p{L}])|cancel\\b|remove\\b|drop\\b)`,
  'u',
)
// A clause ends at punctuation, at a word that sets something aside, or where another ask starts
const boundary = new RegExp(
  [
    `[.,،؛;!?؟\\n]`,
    `(?=\\s(?:و)?(?:خل|خلي|خله|خلها|ابق|ابقي|بس|لكن|ليس|الا|ما عدا|لا)(?![\\p{L}]))`,
    `(?=\\s(?:و)?مو(?! (?:لازم|محتاج))(?![\\p{L}]))`,
    `(?=\\sو(?:ابي|ابغي|ابغا|اريد|دور|ابحث|اضف|${arabicVerb})(?![\\p{L}]))`,
    `(?=\\s(?:but|except|keep|not)\\b)`,
    `(?=\\sand (?:cancel|remove|drop|i need|i want|find|add|get|book|look)\\b)`,
  ].join('|'),
  'u',
)
const setAside =
  /^\s*(?:و)?(?:خل|خلي|خله|خلها|ابق|ابقي|مو|ليس|لا|ما عدا|الا|keep|not|except|but keep)(?![\p{L}])/u

const filler = new Set(
  (
    'طلب طلبي طلبك حجز حجزي حجزك موعد موعدي اليوم بكره غدا هذا هذي هذه ذا لي من في علي عن مع لو سمحت ' +
    'خلاص الان الحين بس شكرا يعطيك العافيه فضلك تكفي ايه اي نعم يا اوكي تمام لا ما عاد شي شيء ممكن ' +
    'تقدر حق حقي تبع انا ' +
    'the for in at to on of my an it this that one please thanks thank you now just ok okay and can ' +
    'could would we no anymore request order booking'
  ).split(' '),
)
const everything = new Set('كل كلها كلهم طلبين طلبات اثنين ثنتين both all everything'.split(' '))
// Places in the listed order, in folded letters. -1 is the last one.
const places: Record<string, number> = {
  اول: 0,
  اولي: 0,
  first: 0,
  ثاني: 1,
  ثانيه: 1,
  تاني: 1,
  second: 1,
  ثالث: 2,
  ثالثه: 2,
  third: 2,
  اخير: -1,
  اخيره: -1,
  last: -1,
}
const prepositions = new Set('في من علي عن مع in for at near to on of'.split(' '))

const tokens = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const words = (list: string[]) =>
  list
    .map((word) => word.replace(/^(?:و|ف|ب)?(?:ال|لل)/, ''))
    .filter((word) => word.length > 1 && !filler.has(word) && !prepositions.has(word))
// «شقتي» is «شقة», "apartments" is "apartment"
const forms = (word: string) => [
  word,
  word.replace(/(?:تي|تك|تنا)$/, 'ه'),
  word.replace(/(?:ي|ك|ها|نا)$/, ''),
  word.replace(/s$/, ''),
]

/**
 * A word of its own decides first. Otherwise «الأول» or "the second" counts among the requests the
 * other words fit, or all of them when no word fits any.
 */
function pointed(asked: string[], requests: readonly Request[]) {
  const byName = named(asked, requests)
  if (byName.size) return byName
  const fits = requests.filter(({ goal }) => {
    const own = words(tokens(fold(goal)))
    return asked.some((word) => meanings(word).some((f) => own.includes(f)))
  })
  const list = fits.length ? fits : requests
  const found = asked.flatMap((word) => {
    const place = places[word]
    const hit = place === undefined ? undefined : list.at(place)
    return hit ? [hit.id] : []
  })
  return new Set(found)
}

// Everyday names for one kind of request, so a goal saved as «شقة» answers to "apartment".
const alike = [
  'شقه apartment flat ايجار rent سكن',
  'مكيف تكييف ac',
  'فني technician صيانه maintenance',
  'سباك سباكه plumber plumbing',
  'كهربائي كهرباء electrician',
  'سياره car',
  'سطحه tow',
].map((group) => group.split(' '))

const meanings = (word: string) =>
  forms(word).flatMap((form) => alike.find((group) => group.includes(form)) ?? [form])

/** Requests identified by a word no other request shares. Words naming the thing come first. */
function named(asked: string[], requests: readonly Request[]) {
  const parsed = requests.map(({ id, goal }) => {
    const all = tokens(fold(goal))
    // «شقة للإيجار بالرياض»: what follows a preposition only describes the request
    const cut = all.findIndex((t, i) => i > 0 && (prepositions.has(t) || /^(?:بال|لل)/.test(t)))
    return { id, head: words(cut < 0 ? all : all.slice(0, cut)), all: words(all) }
  })
  for (const part of ['head', 'all'] as const) {
    const found = new Set<string>()
    for (const word of asked) {
      const hits = parsed.filter((r) => meanings(word).some((f) => r[part].includes(f)))
      if (hits.length === 1) found.add(hits[0]!.id)
    }
    if (found.size) return found
  }
  return new Set<string>()
}

/** True when the words do not support cancelling every chosen request. */
export function unclearCancel(
  message: string,
  open: readonly Request[],
  chosen: readonly string[],
): boolean {
  const targets = chosen.filter((id) => open.some((r) => r.id === id))
  if (!targets.length) return false
  const kept: string[] = []
  const wanted: { at: number; words: string[] }[] = []
  const other: { at: number; words: string[] }[] = []
  fold(message)
    .split(boundary)
    .forEach((clause, at) => {
      const rest = () => words(tokens(clause.replace(verb, ' ')))
      if (negated.test(clause)) kept.push(...rest())
      else if (clause.match(verb)) wanted.push({ at, words: rest() })
      else if (setAside.test(clause)) kept.push(...rest())
      else if (clause.trim()) other.push({ at, words: rest() })
    })
  let asked = (wanted.length ? wanted : other).flatMap((c) => c.words)
  // «الشقة، ألغها»: the thing comes before the verb
  if (wanted.length && !asked.length)
    asked = other.filter((c) => c.at < wanted[0]!.at).at(-1)?.words ?? []
  const allowed = asked.some((word) => everything.has(word))
    ? new Set(open.map((r) => r.id))
    : pointed(asked, open)
  // "Cancel it" is clear only when there is one thing it can mean
  if (wanted.length && !asked.length && open.length === 1) allowed.add(open[0]!.id)
  for (const id of pointed(kept, open)) allowed.delete(id)
  return targets.some((id) => !allowed.has(id))
}

export function whichText(arabic: boolean, goals: string[]) {
  const names = goals.map((goal) => (arabic ? '«' + goal + '»' : '“' + goal + '”'))
  return arabic
    ? 'ما حذفت أي طلب لأن المقصود بالإلغاء غير واضح. أي طلب تقصد: ' +
        names.join(' أو ') +
        '؟ اكتب «ألغ» مع اسمه.'
    : 'I have not dropped any request because it is unclear which one you meant. Which request should I cancel: ' +
        names.join(' or ') +
        '? Type “cancel” with its name.'
}
