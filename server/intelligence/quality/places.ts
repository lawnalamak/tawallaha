/**
 * Where a text puts something, other than the cities in the list. There is no list of every
 * district, so a word counts only when something says it is a place: «حي» before it, «علاقے» after
 * it, its place beside a city, a compound name, the common districts, or «من» and «إلى» in a move.
 * «في» alone says nothing: what follows it is as often a room or a thing.
 */
import { roles } from './direction.js'
import { fold, services } from './target.js'
import { list } from './words.js'

const set = (words: string) => new Set(list(words).map(fold))

// «بالروضه», «للملقا», «عالملقا»: the word with and without what is attached to it
export const cores = (word: string) => [
  word,
  word.replace(/^و(?=.{2})/, ''),
  word.replace(/^و?(?:بال|لل|عال|فال|ال|ب|ل|ف|ع)(?=.{2})/, ''),
]

// Before the name, after it, and the words that lead to a place
const heads = set('حي منطقه شارع طريق مخطط ضاحيه')
const tails = set(
  'district neighbourhood neighborhood area علاقہ علاقے محلہ محلے इलाका इलाके मोहल्ला मोहल्ले এলাকা এলাকায় এলাকার মহল্লা মহল্লায়',
)
const leads = set('من الى لين حتى في داخل عند قرب جنب from to in at near')
const genitive = set('کے کی کا के की का')
// «أم الحمام», "King Fahd": the name goes on
const compound = set('ام ابو ابن عبد الملك الامير al el umm abu ibn king prince')
// «شمال جدة», "North Jeddah": a part of a city is a place of its own
const compass = set('شمال جنوب شرق غرب وسط north south east west central downtown')
// A text about taking something somewhere: there «من» and «إلى» say where
const trips = set(
  'نقل انقل ننقل ينقل ترحيل توصيل عفش اثاث سطحه move moving movers transport deliver delivery tow ' +
    'towing منتقل سامان सामान शिफ्टिंग মালামাল আসবাব স্থানান্তর',
)
const articles = set('the a an')

/** Districts common enough to be recognised wherever they stand. */
const named = set(
  'النرجس الملقا الملقى الياسمين العليا حطين العقيق الروضه الصفا المروه السليمانيه الربوه الفيصليه ' +
    'الحمدانيه البوادي العزيزيه الزهراء النسيم قرطبه اليرموك التحليه ابحر الملز المرسلات ' +
    'الغدير الربيع الندى القيروان المونسيه اشبيليه السويدي العريجاء طويق المهديه النهضه ' +
    'البغداديه الاندلس المحمديه السامر الاجاويد السنابل الرحاب الثغر النعيم المرجان الكورنيش العقربيه ' +
    'الثقبه الراكه الجلويه العوالي الشرائع الزاهر قباء ' +
    'narjis malqa yasmin olaya hittin aqiq rawdah rawda safa marwah sulaymaniyah rabwah faisaliyah ' +
    'hamdaniyah aziziyah naseem qurtubah yarmouk tahlia obhur malaz andalus salamah rakah corniche',
)
// «الأدوار العليا» is the upper floors, not the district
const levels = /^(?:ال)?(?:ادوار|دور|طوابق|طابق|طبقه|خزان)$/

// Words a request is made of. None of them is the name of a place.
const ordinary = set(
  // places that are kinds of building, not names
  'بيت منزل شقه فيلا عماره دور طابق مكتب محل مستودع غرفه مطبخ حمام صاله مجلس سطح حوش مدرسه مستشفى فندق ' +
    'استراحه شاليه مزرعه موقع مكان مدينه حي منطقه شارع طريق مخطط house home apartment flat villa office shop ' +
    'store warehouse room kitchen bathroom roof yard building school hotel farm floor place location city ' +
    'street road گھر دفتر घर ऑफिस বাড়ি অফিস ' +
    // time and urgency
    'وقت زمان يوم ساعه دقيقه اسبوع شهر صباح مساء ظهر عصر مغرب عشاء ليل ليله فجر اليوم بكره بكرا باكر غدا ' +
    'امس قبل بعد خلال حال الحال فور اسرع اقرب مستعجل عاجل ضروري طارئ نفس time day morning afternoon evening ' +
    'night noon today tomorrow tonight week month hour asap soon urgent urgently immediately quick fast once ' +
    // price and quoting
    'سعر اسعار عرض عروض تكلفه ريال مبلغ ميزانيه ضمان كفاله تقسيط نقدا كاش اتفاق جمله يوميا شهريا اسبوعيا ' +
    'quote quotes price prices offer offers cost estimate sar budget ' +
    // things and work
    'سياره عفش اثاث ثلاجه غساله فرن سرير كنب طاوله دولاب ستاره باب شباك جهاز اجهزه قطعه متر مربع ماء غاز ' +
    'بخار كهرباء صيانه تصليح اصلاح تركيب فك نقل تنظيف غسيل كشف صب دهان تغيير تسريب تسرب خدمه فني عامل ' +
    'عمال شخص عميل ايجار بيع شراء مطلوب طلب حاجه عطل خراب مشكله كامل الكامل نوع حاله عمل وجه سرعه داخل ' +
    'خارج car furniture fridge washer oven bed sofa table door window device devices part unit units worker ' +
    'workers people person rent sale buy service services fix repair install installation move moving clean ' +
    'cleaning maintenance replace check leak leaking broken problem work need needs needed request required ' +
    // parts of a room and what is put in it
    'سقف جدار حائط ارضيه مدخل ممر درج حديقه بلكونه ورود living bedroom dining garden balcony entrance ' +
    'ceiling wall walls انبوب ملحق ديوانيه جميع حدود guest master all good condition timely manner ' +
    // ends of a move that are not names
    'ورشه مخزن مكتبه جديد قديم ثاني اول ارضي علوي workshop garage new old first second ground upper ' +
    // «to take», "to be moved": "to" before a verb leads nowhere
    'take bring deliver move pick drop collect transport carry remove send provide check see clean be ' +
    // connectives
    'مع بدون دون غير حق تبع بس فقط لو سمحت فضل شكرا يرجى الرجاء احتاج محتاج ابي ابغى ابغا ودي نبي اريد ' +
    'عندي عندنا كل بعض هذا هذه ذا واحد اثنين ثلاثه with without please thanks only all my our your their this ' +
    'that it get do be have help hire look looking find',
)

const vocabulary = new Set([
  ...[...services].flat(),
  ...[...ordinary].flatMap((w) => [w, w.replace(/^ال/, '')]),
])

const prepositions = set(
  'و او ثم من الى في ب ل ع على عن مع لين حتى عند ما لا مو and or of for to from in at on near by the a an ' +
    'سے تک میں کو کے کی کا से तक में को के की का থেকে পর্যন্ত তে কে',
)

const usual = (word: string) =>
  cores(word).some((w) =>
    [w, w.replace(/(?:تي|ها|نا|ي|ك|ه)$/, ''), w.replace(/s$/, '')].some((f) => vocabulary.has(f)),
  )

const isWord = (word: string) => /^[\p{L}\p{M}]+$/u.test(word)

type Span = { start: number; end: number }

/**
 * The positions of words that say where. `known` are the spans already read as a city, a day, an
 * hour or an amount.
 */
export function spots(tokens: readonly string[], known: readonly Span[], cities: readonly Span[]) {
  const taken = new Set(
    known.flatMap(({ start, end }) => Array.from({ length: end - start + 1 }, (_, i) => start + i)),
  )
  const free = (i: number) => {
    const word = tokens[i]
    return !!word && isWord(word) && !taken.has(i) && !prepositions.has(word) && !usual(word)
  }
  const found = new Set<number>()
  const trip = tokens.some((t) => cores(t).some((w) => trips.has(w)))

  // The word at `from`, and the rest of its name
  const onwards = (from: number) => {
    let i = from
    while (articles.has(tokens[i] ?? '')) i++
    if (!free(i)) return
    found.add(i)
    for (let n = 0; n < 2; n++) {
      const word = tokens[i]!
      let next = i + 1
      if (tokens[next] === '-' && compound.has(word)) next++
      if (!(compound.has(word) || /^ال/.test(tokens[next] ?? '')) || !free(next)) return
      found.add(next)
      i = next
    }
  }
  const backwards = (before: number) => {
    let i = before
    while (genitive.has(tokens[i] ?? '')) i--
    if (!free(i)) return
    found.add(i)
    while (
      compound.has(tokens[i - 1] ?? '') ||
      (tokens[i - 1] === '-' && compound.has(tokens[i - 2]!))
    )
      found.add((i -= tokens[i - 1] === '-' ? 2 : 1))
  }

  tokens.forEach((word, i) => {
    const [whole, , bare] = cores(word) as [string, string, string]
    if (heads.has(whole) || heads.has(bare)) onwards(i + 1)
    if (tails.has(word)) {
      backwards(i - 1)
      if (tokens[i + 1] === 'of') onwards(i + 2)
    }
    const next = tokens[i + 1] ?? ''
    if (leads.has(word) && compound.has(next)) onwards(i + 1)
    if (/^(?:al|el|umm)$/.test(word)) onwards(i)
    if (trip && /^(?:من|الى|الي|from|to)$/.test(word)) onwards(i + 1)
    if (trip && /^و?(?:لل|عال)(?=.{3})/.test(word) && free(i)) found.add(i)
    if (compass.has(whole) && cities.some((c) => c.start === i + 1 || c.end === i - 1)) found.add(i)
    // «بالملقا», «للملقا» are «الملقا» with something attached
    const joined = word.replace(/^و?(?:بال|لل|عال|فال)/, 'ال')
    const known = named.has(whole) || named.has(bare) || named.has(joined)
    if (known && !taken.has(i) && !levels.test(tokens[i - 1] ?? '')) found.add(i)
  })

  // «في جدة الروضه», "Jeddah Al Rawdah"
  for (const { end } of cities) if (/^(?:ال.{2}|al$)/.test(tokens[end + 1] ?? '')) onwards(end + 1)

  // «صيانة مكيف في جدة - البغدادية»: a short part of its own beside a city
  const parts: Span[] = []
  let start = 0
  for (let i = 0; i <= tokens.length; i++)
    if (i === tokens.length || !isWord(tokens[i]!)) {
      if (/^\d/.test(tokens[i] ?? '')) continue
      if (i > start) parts.push({ start, end: i - 1 })
      start = i + 1
    }
  const hasCity = (p?: Span) => !!p && cities.some((c) => c.start >= p.start && c.end <= p.end)
  parts.forEach((p, k) => {
    const words = Array.from({ length: p.end - p.start + 1 }, (_, i) => p.start + i)
    if (words.length > 3 || !words.every((i) => free(i) || compound.has(tokens[i]!))) return
    if (hasCity(parts[k - 1]) || hasCity(parts[k + 1])) words.forEach((i) => found.add(i))
  })

  return [...found].sort((a, b) => a - b)
}

// «في المعادي», "in Zarqatoon", «زرقطون میں»: a room, a thing or a place nobody can name in advance
const locatives = set('في داخل عند قرب جنب in at near inside')
const postpositions = set('میں में')
// «بالقرب من X», "close to X": the place comes after the second word
const nearness = set('قرب القرب بالقرب قريب close near')
// Words that only lead to the name
const generic = set('مدينه حي منطقه حاره دوار the a an of city area district quarter')
const works = set(
  'صيانه تصليح اصلاح تركيب فك نقل تنظيف غسيل كشف صب دهان تغيير تعبئه فحص تعقيم repair cleaning clean ' +
    'installation install replace replacement check inspect inspection painting moving refill fix maintenance',
)

/**
 * The positions of the phrases that put something somewhere the customer never wrote: the words
 * after «في» (before «میں», after «ب» beside a city) whose first word is neither the customer's nor
 * a word of the trade. No list of districts is needed: the phrase is left out, whatever it names.
 */
export function unfounded(
  tokens: readonly string[],
  known: readonly Span[],
  cities: readonly Span[],
  said: ReadonlySet<string>,
) {
  const taken = new Set(
    known.flatMap(({ start, end }) => Array.from({ length: end - start + 1 }, (_, i) => start + i)),
  )
  // Places that are clear enough to be asked about are not dropped without a word
  const asked = new Set(spots(tokens, known, cities))
  const town = (i: number) => cities.some((c) => i >= c.start && i <= c.end)
  const word = (i: number) => !!tokens[i] && isWord(tokens[i]!) && !taken.has(i)
  const theirs = (i: number) => usual(tokens[i]!) || written(tokens[i]!, said)
  const joins = (i: number) => {
    const next = /^(?:and|و)$/.test(tokens[i]!) ? i + 1 : i
    if (next === i && !/^و.{3}/.test(tokens[i]!)) return false
    const rest = cores(tokens[next] ?? '')
    return rest.some((w) => works.has(w)) || written(tokens[next] ?? '', said)
  }
  const inside = (i: number) =>
    (word(i) || /^\d+$/.test(tokens[i] ?? '')) &&
    !joins(i) &&
    !locatives.has(tokens[i]!) &&
    (/^(?:and|و)$/.test(tokens[i]!) || !prepositions.has(tokens[i]!))
  const drop = new Set<number>()
  const leaveOut = (from: number, to: number) => {
    const span = Array.from({ length: to - from + 1 }, (_, i) => from + i)
    if (span.some((i) => asked.has(i))) return
    // "in Zarqatoon, Jeddah" keeps its "in" for the city; "near" would change what is said
    const comma = !!tokens[to + 1] && !isWord(tokens[to + 1]!) && town(to + 2)
    const keepsIn = comma && /^(?:في|in)$/.test(tokens[from]!)
    if (keepsIn) span.push(to + 1)
    for (const i of keepsIn ? span.slice(1) : span) drop.add(i)
  }

  tokens.forEach((token, i) => {
    const link = nearness.has(token) && /^(?:من|to)$/.test(tokens[i + 1] ?? '')
    if (link || locatives.has(token)) {
      let head = i + (link ? 2 : 1)
      while (generic.has(tokens[head] ?? '')) head++
      if (!inside(head) || theirs(head)) return
      let end = head
      while (end - head < 4 && inside(end + 1)) end++
      leaveOut(i, end)
    }
    if (postpositions.has(token)) {
      let from = i
      while (inside(from - 1) && !genitive.has(tokens[from - 1]!)) from--
      const link = genitive.has(tokens[from - 1] ?? '') ? from - 1 : from
      if (from < i && town(link - 1) && !theirs(from)) leaveOut(link, i)
    }
    const beside = town(i + 1) || town(i - 1) || (locatives.has(tokens[i + 1] ?? '') && town(i + 2))
    const attached = /^و?(?:بال|فال)(?=.{3})/.test(token) && !nearness.has(token)
    if (attached && beside && word(i) && !theirs(i)) {
      let end = i
      while (/^ال/.test(tokens[end + 1] ?? '') && inside(end + 1)) end++
      leaveOut(i, end)
    }
  })
  return drop
}

/** Which end of a trip the word at `at` was written as, if the words say. */
export const endAt = (tokens: readonly string[], at: number) => {
  const [role] = roles(tokens, [{ start: at, end: at }], () => false)
  return role === 'from' || role === 'to' ? role : undefined
}

/** True when `word` is one of the written words, whatever is attached to either. */
export const written = (word: string, words: ReadonlySet<string>) =>
  cores(word).some((w) => words.has(w))
export const wordsOf = (tokens: readonly string[]) => new Set(tokens.flatMap(cores))
