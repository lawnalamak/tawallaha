/**
 * The day, hour, count, colour and size a customer has since changed or refused, and the words of a
 * search that say them. Same promise as stale-search.ts, which calls this: words are only taken
 * out, and what is not recognised stays. Recognised choices are compared within their own group.
 */
import { moments } from './moments.js'
import { amounts, known } from './values.js'
import { tokenize } from './words.js'

type Kind = 'day' | 'hour' | 'colour' | 'size' | 'count' | 'choice'
/** `unit` names what a count counts; empty for a number on its own. */
export type Detail = { kind: Kind; value: string; unit: string; start: number; end: number }

const forms = (list: [string, string][]) =>
  new Map(list.flatMap(([id, words]) => words.split(' ').map((word) => [word, id] as const)))

// Written in folded letters: «أ» is «ا», «ة» is «ه», «ى» is «ي»
const colours = forms([
  ['black', 'اسود سوداء سودا black'],
  ['white', 'ابيض بيضاء بيضا white'],
  ['red', 'احمر حمراء حمرا red'],
  ['blue', 'ازرق زرقاء زرقا blue'],
  ['green', 'اخضر خضراء خضرا green'],
  ['yellow', 'اصفر صفراء صفرا yellow'],
  ['grey', 'رمادي رماديه رصاصي رصاصيه grey gray'],
  ['beige', 'بيج beige'],
  ['cream', 'سكري سكريه كريمي cream'],
  ['gold', 'ذهبي ذهبيه دهبي gold golden'],
  ['silver', 'فضي فضيه silver'],
  ['brown', 'بني بنيه brown'],
  ['pink', 'وردي ورديه زهري زهريه pink'],
  ['purple', 'بنفسجي بنفسجيه موف purple'],
  ['orange', 'برتقالي برتقاليه orange'],
  ['navy', 'كحلي كحليه navy'],
  ['sky', 'سماوي سماويه'],
  ['turquoise', 'تركواز تركوازي فيروزي turquoise'],
  ['maroon', 'عنابي خمري maroon'],
  ['olive', 'زيتي زيتيه olive'],
  ['clear', 'شفاف شفافه transparent'],
])
const sizes = forms([
  ['big', 'كبير كبيره big large لارج'],
  ['small', 'صغير صغيره small سمول'],
  ['medium', 'وسط متوسط متوسطه medium ميديم'],
  ['xs', 'xs'],
  ['s', 's'],
  ['m', 'm'],
  ['l', 'l'],
  ['xl', 'xl'],
  ['xxl', 'xxl'],
])
// Compare alternatives only within a single group and only on a correction.
// A service can involve several materials, brands or languages at once.
const alternatives = [
  'خشب خشبي خشبية wood | ألمنيوم ألومنيوم aluminum | أكريليك | قماش قماشي fabric | جلد جلدي leather | بلاستيك بلاستيكية plastic | ورق ورقية ورقي paper | زجاج زجاجي | رخام | حديد | ستانلس',
  'سبليت سبلت split | شباك window | مركزي مركزية | صحراوي | كاسيت',
  'أصلي أصلية original | تجاري تجارية aftermarket',
  'مستعمل مستعملة used | جديد جديدة new',
  'أشتري شراء تمليك | إيجار للإيجار استئجار استأجر',
  'شقة | استوديو | فيلا فلة | مكتب | محل | مستودع | أرض',
  'تيس ماعز | خروف ذبيحة | حاشي | عجل',
  'فراولة | شوكولاتة شوكولاته شوكلا شوكولاتا | فانيلا فانيليا | ليمون | مانجو مانجا | توت | كراميل',
  'بلايستيشن سوني | نينتندو | إكسبوكس xbox',
  'تريلا تريلة | دينا | سطحة | لوري | وانيت',
  'تركيا turkey | الهند india | الصين china | إيطاليا italy | ألمانيا germany | مصر egypt | الإمارات uae | السعودية ksa',
  'فرنسي فرنسية french | ألماني ألمانية german | عربي عربية arabic | إنجليزي إنجليزية english | صيني صينية chinese | إسباني إسبانية spanish',
]
const choice = new Map<string, string>()
for (const [group, names] of alternatives.entries()) {
  for (const [value, forms] of names.split('|').entries()) {
    for (const name of tokenize(forms)) choice.set(name, group + ':' + value)
  }
}

// Days, nights, weeks and months all say how long, so one replaces another
const units = forms([
  ['room', 'غرف غرفه حجرات room rooms'],
  ['office', 'مكاتب مكتب'],
  ['hour', 'ساعه ساعات hour hours'],
  ['stay', 'يوم ايام ليله ليالي اسبوع اسابيع شهر شهور اشهر day days night nights week weeks month'],
  ['person', 'شخص اشخاص نفر انفار person persons people'],
  ['ac', 'مكيف مكيفات'],
  ['metre', 'متر امتار م meter meters'],
  ['foot', 'قدم اقدام ft feet'],
  ['inch', 'بوصه انش inch inches'],
  ['piece', 'حبه حبات قطعه قطع pieces'],
  ['chair', 'كرسي كراسي chairs'],
  ['table', 'طاوله طاولات tables'],
  ['bed', 'سرير سراير'],
  ['bath', 'حمام حمامات'],
  ['floor', 'دور ادوار'],
])
const duals = forms([
  ['room', 'غرفتين غرفتان'],
  ['office', 'مكتبين'],
  ['hour', 'ساعتين'],
  ['stay', 'يومين ليلتين اسبوعين شهرين'],
  ['person', 'شخصين نفرين'],
  ['ac', 'مكيفين'],
  ['metre', 'مترين'],
  ['piece', 'حبتين قطعتين'],
  ['chair', 'كرسيين'],
  ['table', 'طاولتين'],
  ['bed', 'سريرين'],
  ['bath', 'حمامين'],
  ['floor', 'دورين'],
])
// «اسبوع» alone is one week
const alone = new Set(['اسبوع', 'شهر', 'week', 'month'])

// Dialect words the shared readers do not know, written the way they do
const spoken = new Map([
  ['بكرا', 'بكره'],
  ['باكر', 'بكره'],
  ['باجر', 'بكره'],
  ['النهارده', 'اليوم'],
  ['انهارده', 'اليوم'],
  ['اتنين', 'اثنين'],
  ['تلاته', 'ثلاثه'],
  ['تلات', 'ثلاث'],
  ['تمانيه', 'ثمانيه'],
])

/** A word of a table, allowing «و» «ب» «ل» «ال» in front of it. */
function look(map: Map<string, string>, token: string) {
  const tries = [token, token.replace(/^و/, '')]
  tries.push(tries[1]!.replace(/^(?:لل|[بلف])?(?:ال)?/, ''))
  return tries.map((t) => map.get(t)).find((v) => v !== undefined)
}

const past = /^(?:و?(?:امس|امبارح|البارحه|بارحه)|yesterday)$/
const nextOne = /^(?:الجاي|الجايه|القادم|المقبل)$/
const districtBefore = /^(?:و|ب|ل)?(?:حي|شارع|مخطط|البحر|بحر|الهلال|الشاي|شاي)$/
const sizeWord = /^و?(?:ال)?(?:مقاس|مقاسي|مقاسه|مقاسها|size)$/
const budgetWord = /^و?(?:ب|ل)?(?:ال)?(?:ميزانيه|ميزانيتي|سعر|budget)$/
const limit = /^و?(?:اقل|اكثر|فوق|تحت|under|over|max)$/
const identifier = /^و?(?:ال)?(?:رقم|شقه|فيلا|دور|طابق|شارع|حي|بلوك)$/
// The word a bare number may follow and still replace a count of named things
const pointing =
  /^(?:و|خلها|خله|خليها|خليه|خليهم|خلهم|خلوها|صار|صارت|صاروا|صرنا|لا|ابي|ابيها|ابغي|نبي|عطوني|عطني|هات|هاتوا|بس|الي|ل|حوالي|تقريبا|يمكن|العدد|عدد|اكثر|it|to)$/
const notNoun =
  /^(?:و|او|بس|لو|الحين|فقط|تكفي|يكفي|احسن|انسب|افضل|من|الي|مو|لا|بدل|ريال|ر|sar|اذا|عشان|يا|now|please|instead|only|sorry|في|عندي|لازم|تقريبا|كذا|مره|والله)$/
const sameWord: Record<string, string> = {
  بكرا: 'بكره',
  باكر: 'بكره',
  غدا: 'بكره',
  غد: 'بكره',
  صباح: 'صبح',
  صباحا: 'صبح',
  ظهرا: 'ظهر',
  عشا: 'عشاء',
  عصرا: 'عصر',
  مسا: 'مساء',
}

/** The words that tell one day or hour from another, without «يوم», «الساعه» or «الجاي». */
const momentName = (tokens: string[]) =>
  tokens
    .filter((t) => !/^(?:يوم|on|next|الساعه|ساعه|at|الجاي|الجايه|القادم|القادمه|المقبل)$/.test(t))
    .map((t) => t.replace(/^(?:لل|[بل]?ال)(?=.{2})|^ل(?=بكر)/, ''))
    .map((t) => sameWord[t] ?? t)
    .join(' ')

/** Every detail a text names. `money` are amounts the budget check has already claimed. */
function read(written: string[], money: readonly number[]) {
  const tokens = written.map((t) => spoken.get(t) ?? t)
  const found: Detail[] = []
  const taken = new Set<number>()
  const add = (kind: Kind, value: string, start: number, end = start, unit = '') => {
    found.push({ kind, value, unit, start, end })
    for (let i = start; i <= end; i++) taken.add(i)
  }
  tokens.forEach((token, i) => {
    if (/^(?:ال)?(?:اسبوع|شهر|week|month)$/.test(token) && nextOne.test(tokens[i + 1] ?? ''))
      add('day', 'next ' + token.replace(/^ال/, ''), i, i + 1)
  })
  for (const m of moments(tokens, '2000-01-01')) {
    if (taken.has(m.start)) continue
    const name = momentName(tokens.slice(m.start, m.end + 1))
    // «من امس» says since when, not when to come
    if (past.test(name)) {
      for (let i = m.start; i <= m.end; i++) taken.add(i)
      continue
    }
    add(m.kind === 'hour' ? 'hour' : 'day', name, m.start, m.end)
  }
  tokens.forEach((token, i) => {
    if (taken.has(i)) return
    const before = tokens[i - 1] ?? ''
    // «اكس لارج» is one size
    if (/^و?(?:اكس|x)$/.test(token) && /^(?:لارج|سمول|large|small)$/.test(tokens[i + 1] ?? ''))
      return add('size', /^(?:لارج|large)$/.test(tokens[i + 1]!) ? 'xl' : 'xs', i, i + 1)
    const colour = look(colours, token)
    if (colour && !districtBefore.test(before)) return add('colour', colour, i)
    const size = look(sizes, token)
    // «وسط البلد» is downtown, not a size
    const downtown = size === 'medium' && /^(?:البلد|المدينه|السوق)$/.test(tokens[i + 1] ?? '')
    if (size && !downtown) return add('size', size, i)
    const alternative = look(choice, token)
    // Leave nouns available to the count reader («٣ مكاتب», «٢ شقة»).
    if (alternative && !known(before) && !/^\d/.test(before))
      return add('choice', alternative, i, i, alternative.split(':')[0]!)
    const dual = look(duals, token)
    if (dual) return add('count', '2', i, i, dual)
    if (alone.has(token.replace(/^و?ل?/, '')) && !known(before) && !/^\d|^كل$/.test(before))
      add('count', '1 ' + token.replace(/^و?ل?/, ''), i, i, 'stay')
  })
  for (const a of amounts(tokens.map((t, i) => (taken.has(i) ? '#' : t)))) {
    const before = tokens[a.start - 1] ?? ''
    const earlier = tokens[a.start - 2] ?? ''
    const next = tokens[a.end + 1] ?? ''
    const noun =
      /^\p{L}/u.test(next) && !notNoun.test(next) && !taken.has(a.end + 1) && !known(next)
    const unit = noun ? (look(units, next) ?? next.replace(/^ال/, '')) : ''
    if (/^\d{7,}$/.test(tokens[a.start]!) || /^[a-z]$/.test(before)) continue
    if (money.includes(a.value) || /^(?:ريال|ر|sar|sr)$/.test(next)) continue
    if (budgetWord.test(before) || budgetWord.test(earlier)) continue
    if (limit.test(before) || (/^(?:من|عن|than)$/.test(before) && limit.test(earlier))) continue
    if (identifier.test(before) && !look(units, next)) continue
    const sized = sizeWord.test(before) || sizeWord.test(earlier)
    found.push({
      kind: 'count',
      value: String(a.value),
      unit: sized ? 'size' : unit,
      start: a.start,
      end: a.end,
    })
  }
  return found.sort((a, b) => a.start - b.start)
}

// «صار عندي تسريب» tells what happened, it changes nothing
const changeVerb =
  /(?:^| )و?(?:خلها|خله|خليها|خليه|خليهم|خلهم|خلوها|خلنا|غير|غيرها|غيره|عدل|عدلها|بدل|بدال|بدلها|حولها|صار(?! (?:عندي|عندنا|لي|لنا|معي|معنا|فيه|في|له|ما|تسرب|يسرب|تهرب|تطلع|تطفي|يطفي|تفصل|يفصل))|صارت(?! (?:تسرب|تهرب|تطلع|تطفي|تفصل|تنقط|تخر|تعلق|ترجف|تسخن))|صاروا|صرنا|تغير|قدمها|قدمه|اخرها|اخره|اجلها|اجله|قصدي|اقصد|غلطت|رجعها|رجعه|change|make|instead|actually|sorry)(?: |$)|^(?:لا|بلاش) /
const preferred =
  /(?:^| )(?:احسن|انسب|افضل|ازين|تكفي|يكفي|يكفيني|يناسبني|تناسبني|better)(?: |$)|(?:^| )(?:اكثر|زادت|زاد|نقص|ما يكفي|ما تكفي|(?:طلع|طلعت|صار) (?:صغير|صغيره|كبير|كبيره|ضيق|واسع))(?: |$)/
// «العيال يبون الجمعه» moves a booking; a wish for another colour may be a second thing
const wanted = /(?:^| )(?:يبون|يبي|تبي|نبي|يبغون|بدهم|عايزين|دايرين)(?: |$)/
// «وغرفه النوم خلها بيج» and «والصاله خلها رمادي» speak of another part, not a change of mind
const another =
  /^و(?!خل|غير|بدل|صار|عدل|لا |يوم|الوقت|اللون|المقاس|العدد|الله)\p{L}|^و?اما |(?:غرفه|المجلس|الصاله|المطبخ|الحمام|الباقي)(?: \p{L}+)? (?:خلها|خليها|خله|خليه)(?: |$)/u
// A second thing, a choice, or a fallback («لو ما قدر خلها بكره») keeps both
const additive =
  /(?:^| )(?:كمان|ايضا|كذلك|برضو|برضه|زياده|معه|معها|وبعد|ابي بعد|بعد ابي|او|ولا|والا|ما تفرق|ما يفرق|(?:لو|اذا|ان) (?:ما(?! عليك)|تعذر)|and|also|plus|or|otherwise)(?: |$)/
const question = /[?؟]|^و?(?:هل|فيه|في منه|عندكم|عندهم|is there|do you)(?: |$)/
const otherRequest =
  /^و?(?:طلب ثاني|طلب اخر|شي ثاني|موضوع ثاني|another request|new request)(?: |$)|^و?بالمناسبه .*(?:ابي|ابغي|احتاج|دور)(?: |$)/
// «العصر ما يناسبني»: turned down after it is named
const refusedAfter =
  /^(?:ما (?:اقدر|نقدر|يناسبني|يناسبنا|يمديني|يصلح|ينفع|يعجبني|تعجبني|ابيه|ابيها)|مو (?:مناسب|مناسبه|زين|حلو)|محجوز عندي)(?: |$)/
const negator = /^(?:مو|مب|مش|موب|مهوب|ماني|ما|لا|بلاش|بدون|not)$/
// What may stand between a negation and the thing it turns down
const between = /^(?:لون|اللون|يوم|الساعه|مقاس|ابي|ابيه|ابيها|ابغي|اقدر|نقدر|want)$/
const filler =
  /^(?:لا|طيب|تمام|اوكي|ok|okay|no|لون|اللون|لونها|لونه|مقاس|مقاسي|يوم|الساعه|بعد|قبل|بس|لو|سمحت|please|size)$|^[^\p{L}\p{N}]+$/u

// «وبيج» adds a second one; the «و» of «وسط», «وردي» and «واحد» is their own
const joined = (t: string) =>
  /^و/.test(t) && !colours.has(t) && !sizes.has(t) && !choice.has(t) && !/^و(?:احد|حده)$/.test(t)

const same = (a: Detail, b: Detail) =>
  a.kind === b.kind && a.value === b.value && (!a.unit || !b.unit || a.unit === b.unit)

/**
 * The details no longer wanted and those that still stand, from the customer's turns, oldest first.
 * `returning` is «نرجع للأول»: what another request set aside comes back.
 */
export function staleDetails(
  turns: readonly { tokens: string[]; money: readonly number[] }[],
  returning: boolean,
) {
  let live: Detail[] = []
  let gone: Detail[] = []
  let aside: Detail[] = []
  for (const { tokens: written, money } of turns) {
    const folded = written.join(' ')
    const tokens = [...written]
    // «لا بيج»: the «no» answers what came before, unless it forbids a change («لا تخليها»)
    if (tokens[0] === 'لا' && !/^ت/.test(tokens[1] ?? '')) tokens[0] = '،'
    if (otherRequest.test(folded)) {
      aside.push(...live)
      live = []
    }
    const found = read(tokens, money)
    const refused = found.filter((d) => {
      let i = d.start - 1
      while (between.test(tokens[i] ?? '')) i--
      // «اي لون غير الازرق» turns blue down; «غير اللون» asks for a change
      const except = tokens[i] === 'غير' && /^(?:لون|اللون|اي|شي)$/.test(tokens[i - 1] ?? '')
      return (
        except ||
        negator.test(tokens[i] ?? '') ||
        refusedAfter.test(tokens.slice(d.end + 1).join(' ')) ||
        (d.kind === 'choice' &&
          /^(?:غالي|غاليه|ما يناسبني)$/.test(tokens[d.end + 1] ?? '') &&
          found.some((x) => x.kind === 'choice' && x.unit === d.unit && x.value !== d.value) &&
          !question.test(folded) &&
          !additive.test(folded))
      )
    })
    const replacedHere = found.filter(
      (d) =>
        /^(?:من|بدل|بدال|عن)$/.test(tokens[d.start - 1] ?? '') &&
        changeVerb.test(folded) &&
        live.some((l) => same(l, d)),
    )
    const out = [...refused, ...replacedHere]
    gone.push(...out)
    live = live.filter((l) => !out.some((d) => same(l, d)))
    const said = found.filter((d) => !out.includes(d))
    const covered = new Set(found.flatMap((d) => [d.start, d.end]))
    const bare = tokens.every((t, i) => covered.has(i) || filler.test(t))
    const changing = changeVerb.test(folded) || preferred.test(folded) || refused.length > 0
    const before = live
    const counts = before.filter((l) => l.kind === 'count')
    const dropped = new Set<Detail>()
    for (const d of said) {
      const moment = d.kind === 'day' || d.kind === 'hour'
      if (d.kind === 'choice') {
        // «خلها خشب» is a correction; «هل فيه خشب؟» and «خشب أو زجاج» keep both.
        if (!(
          changing ||
          wanted.test(folded) ||
          /(?:^| )(?:عادي|احلي|الافضل|بدلا)(?: |$)/.test(folded)
        ))
          continue
        if (said.some((x) => x !== d && x.kind === 'choice' && x.unit === d.unit)) continue
      } else if (!(changing || bare || (moment && wanted.test(folded)))) continue
      if (additive.test(folded) || another.test(folded) || question.test(folded)) continue
      if (joined(tokens[d.start]!)) continue
      for (const old of before) {
        if (old.kind !== d.kind || old.value === d.value) continue
        if (
          d.kind === 'choice' &&
          (old.unit !== d.unit ||
            before.filter((x) => x.kind === 'choice' && x.unit === d.unit).length > 1)
        )
          continue
        // Counts of different things both stand; a bare number replaces the only count there is
        if (d.kind === 'count' && old.unit !== d.unit) {
          if ((d.unit && old.unit) || counts.length !== 1) continue
          const lead = tokens
            .slice(0, d.start)
            .reverse()
            .find((t) => /[\p{L}\p{N}]/u.test(t))
          if (!d.unit && lead && !pointing.test(lead)) continue
        }
        dropped.add(old)
      }
    }
    gone.push(...dropped)
    live = [...before.filter((l) => !dropped.has(l)), ...said]
    gone = gone.filter((g) => !said.some((d) => same(g, d)))
    aside = aside.filter((g) => !said.some((d) => same(g, d)))
  }
  const stale = [...gone, ...(returning ? [] : aside)]
  return { stale: stale.filter((s) => !live.some((l) => same(l, s))), live }
}

/** Which of a query's words say something stale. */
export function detailWords(
  words: readonly string[],
  { stale, live }: { stale: readonly Detail[]; live: readonly Detail[] },
) {
  const drop = new Set<number>()
  if (!stale.length) return drop
  const tokens: string[] = []
  const owner: number[] = []
  words.forEach((word, w) => {
    for (const token of tokenize(word)) {
      tokens.push(token)
      owner.push(w)
    }
  })
  const found = read(tokens, [])
  const gone = found.filter((d) => stale.some((s) => same(s, d)) && !live.some((l) => same(l, d)))
  /** A word goes only when all of it says the stale thing: «S24» and «3XL» stay whole. */
  const whole = (w: number, start: number, end: number) =>
    owner.every((o, i) => o !== w || (i >= start && i <= end) || /^[بلو]$/.test(tokens[i]!))
  // A search can set the old hour beside the new one, «العصر 9 الليل», which reads as one hour
  for (const d of found) {
    if (gone.includes(d) || (d.kind !== 'day' && d.kind !== 'hour') || d.start === d.end) continue
    for (let i = d.start; i <= d.end; i++) {
      const old = { ...d, value: momentName([tokens[i]!]), start: i, end: i }
      const rest = tokens.slice(d.start, d.end + 1).filter((_, k) => d.start + k !== i)
      const wanted = { ...d, value: momentName(rest) }
      if (stale.some((s) => same(s, old)) && live.some((l) => same(l, wanted))) gone.push(old)
    }
  }
  for (const d of gone) {
    for (let i = d.start; i <= d.end; i++) if (whole(owner[i]!, d.start, d.end)) drop.add(owner[i]!)
    if (d.kind === 'day' || d.kind === 'hour') {
      // «بعد العصر» leaves no «بعد» behind, to be read with the next word
      const lead = owner[d.start]! - 1
      if (/^(?:بعد|قبل|يوم|الساعه|on|at)$/.test(tokenize(words[lead] ?? '').join(' ')))
        if (
          !found.some((f) => !gone.includes(f) && owner[f.start]! <= lead && lead <= owner[f.end]!)
        )
          drop.add(lead)
    }
    if (d.kind === 'count' && d.unit) {
      // «2 people 6 people» loses the first noun; a noun said once stays
      const noun = owner[d.end + 1]
      const again = tokens.some(
        (t, i) => owner[i] !== noun && look(units, t) === d.unit && owner[i] !== owner[d.end],
      )
      if (noun !== undefined && noun !== owner[d.end] && look(units, tokens[d.end + 1]!) && again)
        drop.add(noun)
    }
  }
  return drop
}
