/**
 * Which request the customer's words point at. The model proposes what to cancel; a cancel is
 * applied only when the message supports that choice, otherwise the customer is asked.
 */
import { plain } from './cancellation.js'
import { aboutRoute, endOf } from './route.js'

type Request = { id: string; goal: string; constraints?: Record<string, string> }

export const fold = (text: string) =>
  plain(text)
    .toLowerCase()
    // Dots under Hindi and Bengali letters are typed inconsistently
    .replace(/[\u093c\u09bc]/g, '')
    .replace(/اے ?سی/g, 'ac')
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
    `[.,،؛;!?؟۔।\\n]`,
    `(?=\\s(?:و)?(?:خل|خلي|خله|خلها|ابق|ابقي|بس|لكن|ليس|الا|ما عدا|لا)(?![\\p{L}]))`,
    `(?=\\s(?:و)?مو(?! (?:لازم|محتاج))(?![\\p{L}]))`,
    `(?=\\sو(?:ابي|ابغي|ابغا|اريد|دور|ابحث|اضف|${arabicVerb})(?![\\p{L}]))`,
    `(?=\\sو(?:غير|عدل|بدل)(?![\\p{L}]))`,
    `(?=\\s(?:but|except|keep|not)\\b)`,
    `(?=\\sand (?:change|update|make|set)\\b)`,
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
    'could would we no anymore request order booking ' +
    // Urdu, Hindi and Bengali particles, which goals and messages share
    'کا کی کے کو میں سے پر والا والی کر دو دیں ہزار का की के को में से पर वाला वाली कर दो दें हज़ार हजार ' +
    'এর এই ওই করে দাও দিন হাজার'
  )
    .replace(/[\u093c\u09bc]/g, '')
    .split(' '),
)
const everything = new Set('كل كلها كلهم طلبين طلبات اثنين ثنتين both all everything'.split(' '))
const list = (text: string) => fold(text).split(' ')

// Places in the listed order; the last group is the last one.
const ordinals = [
  'اول اولي first پہلی पहला पहली প্রথম',
  'ثاني ثانيه تاني second دوسری दूसरा दूसरी দ্বিতীয়',
  'ثالث ثالثه third تیسری तीसरा तीसरी তৃতীয়',
  'اخير اخيره last',
].map(list)
function place(word: string) {
  const at = ordinals.findIndex((group) => group.includes(word))
  return at < 0 ? undefined : at === 3 ? -1 : at
}
// Everyday names for one kind of request, so a goal saved as «شقة» answers to "apartment".
const alike = [
  'شقه apartment flat ايجار rent سكن اپارٹمنٹ فلیٹ کرایہ अपार्टमेंट फ्लैट किराया किराए অ্যাপার্টমেন্ট ফ্ল্যাট ভাড়া',
  'مكيف تكييف ac एसी এসি',
  'فني technician صيانه maintenance ٹیکنیشن मिस्त्री टेक्नीशियन तकनीशियन টেকনিশিয়ান মিস্ত্রি',
  'سباك سباكه plumber plumbing پلمبر प्लंबर प्लम्बर প্লাম্বার',
  'كهربائي كهرباء electrician الیکٹریشن इलेक्ट्रीशियन ইলেকট্রিশিয়ান',
  'سياره car گاڑی कार गाड़ी গাড়ি',
  'سطحه tow',
].map(list)
// The other names of a service, so that «المغسلة» finds the plumber and «العفش» the move
export const services = [
  'سباك سباكه plumber plumbing مغسله حنفيه صنبور ماسوره مواسير سيفون بالوعه مجاري سخان sink tap faucet pipe toilet drain پلمبر سنک نل ٹونٹی پائپ प्लंबर प्लम्बर सिंक नल पाइप প্লাম্বার সিঙ্ক পাইপ',
  'عفش اثاث furniture movers moving سامان शिफ्टिंग सामान फर्नीचर মালামাল আসবাব স্থানান্তর',
  'مكيف مكيفات تكييف ac एसी এসি',
  'كهربائي كهرباء افياش فيش لمبه لمبات electrician electrical socket wiring الیکٹریشن بجلی इलेक्ट्रीशियन बिजली ইলেকট্রিশিয়ান বিদ্যুৎ',
  'سطحه ونش tow towing',
  'تنظيف نظافه clean cleaning cleaner صفائی सफाई পরিষ্কার',
].map(list)
const prepositions = new Set('في من علي عن مع in for at near to on of'.split(' '))

// A name for someone or something that comes to do a job, so it starts a request of its own
const providers = new Set(
  list(
    'سباك سباكه plumber كهربائي electrician سطحه پلمبر الیکٹریشن प्लंबर प्लम्बर इलेक्ट्रीशियन প্লাম্বার ইলেকট্রিশিয়ান',
  ),
)
export const isProvider = (word: string) => providers.has(word.replace(/^و?(?:ال)?/, ''))

const tokens = (text: string) => text.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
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
  word.replace(/(?:ের|টার|টির|টা|টি|কে|র)$/, ''),
]
const meanings = (word: string) =>
  forms(word).flatMap((form) => alike.find((group) => group.includes(form)) ?? [form])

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
  const among = fits.length ? fits : requests
  const found = asked.flatMap((word) => {
    const at = place(word)
    const hit = at === undefined ? undefined : among.at(at)
    return hit ? [hit.id] : []
  })
  return new Set(found)
}

// The head of a goal names the thing; the rest only describes it («شقة للإيجار بالرياض»).
function parts({ id, goal, topics = [] }: Request & { topics?: readonly string[] }) {
  const all = tokens(fold(goal))
  const cut = all.findIndex((t, i) => i > 0 && (prepositions.has(t) || /^(?:بال|لل)/.test(t)))
  const head = words(cut < 0 ? all : all.slice(0, cut))
  return { id, head: [...head, ...topics], all: [...words(all), ...topics] }
}

/** Requests identified by a word no other request shares. Words naming the thing come first. */
function named(asked: string[], requests: readonly Request[]) {
  const parsed = requests.map(parts)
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
  // «الكل باستثناء الفني»: what is excluded is neither asked for nor optional
  const excluded = exceptions(fold(message))
  kept.push(...excluded.spans.flatMap((span) => words(tokens(span))))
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

// A change leaves these as they are: "not the technician", «خل الفني زي ما هو».
const leftAsIs = new RegExp(
  [
    `(?<![\\p{L}])(?:لا|ما|لن)(?: (?:ابي|ابغي|ابغا|ودي))? ت?(?:غير|عدل|بدل|تلمس)`,
    `\\b(?:don't|do not|not|never)(?: want to| need to)? (?:change|touch|update|modify)\\b`,
    `^\\s*(?:و)?(?:مو|ليس|ما عدا|الا|لا|not|except)(?![\\p{L}])`,
    `(?:زي ما|مثل ما|كما) هو|علي حاله|\\bas is\\b|\\bunchanged\\b`,
    `(?<![\\p{L}\\p{M}])(?:${list('مت نہیں मत नहीं না যেমন जैसा ویسا वैसा').join('|')})(?![\\p{L}\\p{M}])`,
  ].join('|'),
  'u',
)
// A place counts only when it clearly points at a request: «الأول», "the second one".
const reference = new RegExp(
  [
    `(?<![\\p{L}])و?ال(اول|اولي|ثاني|ثانيه|تاني|ثالث|ثالثه|اخير|اخيره)(?![\\p{L}])`,
    `\\bthe (first|second|third|last)(?= (?:one|request)\\b)`,
    `(${list('پہلی دوسری تیسری').join('|')})(?= درخواست)`,
    `(${list('पहला पहली दूसरा दूसरी तीसरा तीसरी').join('|')})(?= (?:अनुरोध|वाला|वाली))`,
    `(${list('প্রথম দ্বিতীয় তৃতীয়').join('|')})(?= ?(?:অনুরোধ|টা|টি))`,
  ].join('|'),
  'gu',
)
const allOfThem =
  /(?<![\p{L}\p{M}])(?:الكل|كلها|كلهم|كل الطلبات|جميع الطلبات|الطلبين|(?<!يوم )الاثنين(?! (?:الجاي|الجايه|القادم|المقبل))|both|all of them|all the requests|all requests|دونوں|दोनों|দুটোই|উভয়)(?![\p{L}\p{M}])/u

const when = new Set(list('اليوم يوم بكره بكرا غدا today tomorrow tonight آج کل आज कल আজ কাল'))

/** The requests the words are about. `shared` holds those a word fits without picking one. */
export function subjects(text: string, open: readonly Request[]) {
  // When the work is wanted does not say which request is meant
  const asked = words(tokens(text)).filter((word) => !when.has(word))
  const parsed = open.map(parts)
  const hits = asked.map((word) => ({
    word,
    fits: parsed.filter((r) => meanings(word).some((f) => r.head.includes(f))),
  }))
  const ids = new Set(hits.filter((h) => h.fits.length === 1).map((h) => h.fits[0]!.id))
  let shared: typeof parsed = []
  for (const { word, fits } of hits) {
    if (fits.length < 2 || fits.some((r) => ids.has(r.id))) continue
    // Another word may settle it («فني الرياض»), or else the word the goal starts with
    let left = fits.filter((r) =>
      asked.some((w) => w !== word && meanings(w).some((f) => r.all.includes(f))),
    )
    if (left.length !== 1) left = fits.filter((r) => meanings(word).includes(r.head[0]!))
    if (left.length === 1) ids.add(left[0]!.id)
    else shared = fits
  }
  // Places only count when the names did not already settle it
  if (!ids.size || shared.length) {
    const among = shared.length ? shared : parsed
    for (const match of text.matchAll(reference)) {
      const hit = among.at(place(match.slice(1).find(Boolean)!)!)
      if (!hit) continue
      ids.add(hit.id)
      shared = []
    }
  }
  // A kind of request that no open goal mentions points somewhere else
  const elsewhere = asked.some(
    (word) =>
      forms(word).some((f) => alike.some((group) => group.includes(f))) &&
      !parsed.some((r) => meanings(word).some((f) => r.all.includes(f))),
  )
  return { ids, ambiguous: shared.length > 0, elsewhere }
}

type Said = { role: 'user' | 'assistant'; text: string }

/** The services a text names. */
export const servicesIn = (text: string) => {
  const own = words(tokens(fold(text))).flatMap(forms)
  return services.filter((group) => group.some((word) => own.includes(word)))
}

/** Each request also answering to the other names of its service. */
export const withTopics = <T extends Request>(requests: readonly T[]) =>
  requests.map((r) => ({ ...r, topics: servicesIn(r.goal).flat() }))

/** The one request an unanswered question of ours is about, if there is exactly one. */
function followUp(history: readonly Said[], open: readonly Request[]) {
  const last = history.at(-1)
  if (last?.role !== 'assistant' || !/[?؟]/.test(last.text)) return
  let { ids } = subjects(fold(last.text), withTopics(open))
  if (!ids.size) {
    const before = [...history].reverse().find((turn) => turn.role === 'user')
    ids = subjects(fold(before?.text ?? ''), withTopics(open)).ids
  }
  return ids.size === 1 ? [...ids][0] : undefined
}

// «الكل إلا الفني»: what follows the marker is left out. In Urdu, Hindi and Bengali it comes before.
const before = new RegExp(
  `(?<![\\p{L}])(?:الا(?! (?:ربع|ثلث)(?![\\p{L}]))|ما عدا|ماعدا|عدا|باستثناء|سوي|من غير|بدون|(?<=(?:الكل|كلها|كلهم|الطلبين|الاثنين) )غير|except(?: for)?|excluding|but not|all but|other than|apart from|سوائے)(?![\\p{L}])` +
    `((?:(?!\\s(?:الي|ل\\s|لـ|to\\s|into\\s|و?(?:خل|غير|عدل|بدل)|(?:بكره|بكرا|باكر|غدا|الساعه|tomorrow)(?![\\p{L}])))[^\\d٠-٩۰-۹०-९০-৯.,،؛;!?؟۔।\\n])*)`,
  'gu',
)
const following = new RegExp(
  // The excluded noun, never the amount before it
  `((?:(?!ہزار|هزار|हजार|হাজার|لاکھ|लाख)[^\\s.,،؛;!?؟۔।\\d۰-۹०-९০-৯]+ ){1,2})(?:کے علاوہ|کے سوا|${list('को छोड़कर').join(' ')}|के अलावा|के सिवा|${list('ছাড়া').join('')}|বাদে)(?![\\p{L}\\p{M}])`,
  'gu',
)
export function exceptions(folded: string) {
  const spans: string[] = []
  const take = (_match: string, span: string) => {
    spans.push(span.trim())
    return ' , '
  }
  const rest = folded.replace(before, take).replace(following, take)
  return { spans, rest }
}

/** A clause that leaves something as it is, or cancels it, asks for no change. */
export const isKept = (clause: string) => leftAsIs.test(clause) || negated.test(clause)

/** True when the words, or the question they answer, do not support every chosen change. */
export function unclearUpdate(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  chosen: readonly string[],
): boolean {
  if (!chosen.length) return false
  // Unknown, closed or repeated ids are never changed
  if (chosen.some((id) => open.filter((r) => r.id === id).length !== 1)) return true
  const named = withTopics(open)
  const asked: string[] = []
  const kept: string[] = []
  const { spans, rest } = exceptions(fold(message))
  for (const clause of rest.split(boundary)) {
    // «بس الفني لا»: a bare "no" or "leave it" sets aside what was just named
    if (/^\s*(?:لا|لا لا|خله|خلها|مو)\s*$/u.test(clause)) kept.push(asked.pop() ?? '')
    else if (isKept(clause)) kept.push(clause)
    else if (!clause.match(verb)) asked.push(clause) // a clause that cancels is not about changes
  }
  const text = asked.join(' , ')
  const all = allOfThem.test(text)
  const left = spans.map((span) => subjects(span, named))
  // An exception we cannot place might be any of them
  if (left.some((s) => s.ambiguous || (all && !s.ids.size))) return true
  const leftOut = new Set(left.flatMap((s) => [...s.ids]))
  if (chosen.some((id) => leftOut.has(id))) return true
  const excluded = subjects(kept.join(' , '), named).ids
  const targets = new Set(chosen)
  // «الكل» means every request that was not left out
  if (all) {
    const wanted = open.filter((r) => !leftOut.has(r.id) && !excluded.has(r.id))
    return wanted.length !== targets.size || wanted.some((r) => !targets.has(r.id))
  }
  const { ids, ambiguous, elsewhere } = subjects(text, named)
  if (ambiguous) return true
  // «لا العكس»، «الوجهة الدمام»: only a request with two ends can be meant
  const routed = open.filter((r) => Object.keys(r.constraints ?? {}).some(endOf))
  if (!ids.size && !elsewhere && routed.length === 1 && aboutRoute(message))
    return chosen.some((id) => id !== routed[0]!.id)
  if (chosen.some((id) => excluded.has(id) && !ids.has(id))) return true
  // Every request named must be the one changed, and no other
  if (ids.size) return targets.size !== ids.size || chosen.some((id) => !ids.has(id))
  if (elsewhere) return true
  if (open.length === 1) return false
  const subject = followUp(history, open)
  return chosen.some((id) => id !== subject)
}

const changeCopy = {
  ar: {
    ask: 'ما عدلت أي طلب لأن المقصود بالتعديل غير واضح. أي طلب تقصد: {names}؟ اكتب اسمه مع التغيير.',
    value:
      'ما عدلت شيئاً لأن القيمة الجديدة غير واضحة. أي طلب تقصد: {names}؟ اكتب اسمه مع القيمة كاملة، مثل «٣٠ ألف».',
    or: ' أو ',
    none: 'ما عندي طلب مفتوح أعدله.',
    saved: 'وسجلت: ',
  },
  en: {
    ask: 'I have not changed any request because it is unclear which one you meant. Which request should I change: {names}? Send its name with the change.',
    value:
      'I have not changed anything because the new value is unclear. Which request do you mean: {names}? Send its name with the full value, such as “30000”.',
    or: ' or ',
    none: 'There is no open request for me to change.',
    saved: 'Also saved: ',
  },
  ur: {
    ask: 'میں نے کوئی درخواست تبدیل نہیں کی کیونکہ واضح نہیں کہ آپ کی مراد کون سی ہے۔ کون سی درخواست بدلوں: {names}؟ اس کا نام تبدیلی کے ساتھ لکھیں۔',
    value:
      'میں نے کچھ تبدیل نہیں کیا کیونکہ نئی قیمت واضح نہیں۔ کون سی درخواست: {names}؟ اس کا نام پوری قیمت کے ساتھ لکھیں۔',
    or: ' یا ',
    none: 'تبدیل کرنے کے لیے کوئی کھلی درخواست نہیں ہے۔',
    saved: 'محفوظ بھی کر لیا: ',
  },
  hi: {
    ask: 'मैंने कुछ नहीं बदला, क्योंकि साफ़ नहीं है कि आपका मतलब किस अनुरोध से है: {names}? बदलाव के साथ उसका नाम लिखें।',
    value:
      'मैंने कुछ नहीं बदला, क्योंकि नई रकम साफ़ नहीं है। किस अनुरोध में: {names}? पूरी रकम के साथ उसका नाम लिखें।',
    or: ' या ',
    none: 'बदलने के लिए कोई खुला अनुरोध नहीं है।',
    saved: 'यह भी सहेज लिया: ',
  },
  bn: {
    ask: 'আমি কিছু বদলাইনি, কারণ আপনি কোন অনুরোধ বোঝাচ্ছেন তা স্পষ্ট নয়: {names}? পরিবর্তনের সঙ্গে তার নাম লিখুন।',
    value: 'আমি কিছু বদলাইনি, কারণ নতুন অঙ্কটি স্পষ্ট নয়। কোন অনুরোধ: {names}? পুরো অঙ্কসহ তার নাম লিখুন।',
    or: ' নাকি ',
    none: 'বদলানোর মতো কোনো খোলা অনুরোধ নেই।',
    saved: 'এটিও সংরক্ষণ করেছি: ',
  },
}

export function whichChangeText(
  language: string,
  goals: string[],
  added: string[] = [],
  value = false,
) {
  const [base = '', script] = language.toLowerCase().split('-')
  // Romanised Hindi, Urdu and Bengali readers get English rather than a script they did not use
  const key = script === 'latn' || !(base in changeCopy) ? 'en' : (base as keyof typeof changeCopy)
  const copy = changeCopy[key]
  const quoted = (goal: string) => (key === 'en' ? '“' + goal + '”' : '«' + goal + '»')
  return [
    goals.length
      ? (value ? copy.value : copy.ask).replace('{names}', () => goals.map(quoted).join(copy.or))
      : copy.none,
    added.length ? copy.saved + added.map(quoted).join(copy.or === ' or ' ? ', ' : '، ') : '',
  ]
    .filter(Boolean)
    .join('\n')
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
