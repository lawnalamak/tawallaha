/**
 * Takes out of a search what the customer has since replaced, refused or cancelled: the city and
 * budget here, the day, hour, count, colour and size in stale-details.ts. It only removes words, so
 * nothing new can leave. Read from the customer's own turns, oldest first. A backstop over wording:
 * what it does not recognise stays as the model wrote it.
 */
import { cities, cityRoles, startsThere } from './details.js'
import { detailWords, staleDetails } from './stale-details.js'
import { amounts, standing } from './values.js'
import { tokenize } from './words.js'

type Place = { id: number; role: 'from' | 'to' | 'at' }

// Read against folded words: «أ» is «ا» and «ة» is «ه».
const budgetWord = /^و?(?:ب|ل)?(?:ال)?(?:ميزانيه|ميزانيتي|حدود|سعر|budget)$/
const currency = /^(?:ريال|ر|sar|sr)$/
const noBudget =
  /(?:^| )(?:بدون|بلا|ما عندي|الغ|الغي|انس|انسي|no|without) (?:ال)?(?:ميزانيه|ميزانيتي|budget)(?: |$)|(?:ال)?ميزانيه مفتوحه|السعر مو مهم/
// «بالمناسبة» alone is often a side remark; with a request word after it, it opens another request
const newTopic =
  /^و?(?:ابي بعد|ابغي بعد|بعد ابي|كمان ابي|طلب ثاني|شي ثاني|موضوع ثاني)(?: |$)|^و?بالمناسبه .*(?:ابي|ابغي|احتاج|دور)(?: |$)/
// A move has two ends, and «or» keeps both places
const move = /نقل|شحن|توصيل|اشحن|اوصل|يوصل|رحله|تذكره|سفر|مشوار|(?:^| )(?:ship|deliver|move|flight)/
const either = /(?:^| )(?:و?(?:او|اذا ما|لو ما|كمان|ايضا|كذلك|or)|ولا)(?: |$)/
// «يوصل جدة»: the city named is where it ends up
const arrives = /(?:^| )(?:يوصل|توصل|يوصله|توصله|وصله|لين)(?: |$)/
// A figure with a unit, or an hour, is not money
const unit =
  /^(?:قدم|متر|م|كيلو|كجم|كم|سنه|سنوات|انش|بوصه|لتر|طن|شخص|اشخاص|غرف|غرفه|حبه|حبات|قطعه|ساعه|ساعات|يوم|ايام|درجه|الساعه)$/
const asksAgain = /^و?(?:ابي|ابغي|ابغا|احتاج|دور|ابحث|اريد|عايز|بدي|i need|find)(?: |$)/
// «من X» alone says where something starts; with a change word it names the value being replaced
const changes =
  /(?:^| )و?(?:خلها|خله|خليها|غير|غيرها|غيره|عدل|عدلها|بدل|بدال|حولها|change|instead)(?: |$)/
const goingBack = /(?:^| )(?:نرجع|ارجع|رجعنا|back to)(?: |$)/
const correction = /^(?:لا )?(?:خلها|خله|خليها|صارت|اقدر اوصل|نقدر نوصل)(?: |$)/

// «لا أنا بالرياض»: «no,» answers what came before, it does not refuse what follows
const answersNo = /^(?:انا|احنا|نحن|الحين|في|ابي|ابيه|ابيها|ابغي|ابغا|ابغاها|خلها|خله|خليها)$/

// «خلها أونلاين» leaves no place to search in; «العنوان الصحيح حائل» moves the far end
const online =
  /(?:^| )(?:خلها|خله|خليها|صارت|ابيها|ابيه|make it) (?:اونلاين|اون لاين|عن بعد|online|remote)(?: |$)/
const corrected = /^لا [،,] |(?:^| )(?:العنوان|الوجهه) (?:الصحيح|الصحيحه|صار|هو)(?: |$)/

/** Amounts said as money: marked by a budget word before or a currency after. */
function budgets(tokens: string[], found: ReturnType<typeof amounts>) {
  return found.filter((a) => {
    const before = tokens.slice(Math.max(0, a.start - 2), a.start)
    if (unit.test(before.at(-1) ?? '') || unit.test(tokens[a.end + 1] ?? '')) return false
    return (
      currency.test(tokens[a.end + 1] ?? '') ||
      (a.value >= 1000 && a.end > a.start && tokens[a.start - 1] === 'ب') ||
      (before.some((t) => budgetWord.test(t)) && !before.some((t) => /^\d/.test(t)))
    )
  })
}

export function staleValues(turns: readonly string[]) {
  let live: Place[] = []
  let money: number[] = []
  const refused = new Set<number>()
  const replaced = new Set<number>()
  const declined = new Set<string>()
  const previous = new Set<string>()
  const dropped = new Set<number>()
  const setAside = new Set<number>()
  const heard: { tokens: string[]; money: number[] }[] = []
  let last: { folded: string; cities: number; numbers: number[] } = {
    folded: '',
    cities: 0,
    numbers: [],
  }
  for (const turn of turns) {
    // A picture's description is not the customer's words
    if (turn.includes('[image-description]')) continue
    const tokens = tokenize(turn)
    const written = [...tokens]
    if (tokens[0] === 'لا' && answersNo.test(tokens[1] ?? '')) tokens[0] = '،'
    const folded = tokens.join(' ')
    // A correction ending in «مو X» removes the exact former term, even for
    // products or brands we have never seen. Questions and negated phrases stay intact.
    const words = written.filter((word) => /^\p{L}+$/u.test(word))
    if (!/[?؟]/.test(turn) && !either.test(folded)) {
      const candidate = words.at(-1)
      const rejected =
        /^(?:مو|مب|مش|موب|not)$/.test(words.at(-2) ?? '') &&
        !/^(?:بس|فقط|كل|لازم|شرط|only|just|necessarily)$/.test(candidate ?? '')
      if (candidate && rejected && previous.has(candidate) && candidate.length > 2)
        declined.add(candidate)
      else if (
        changes.test(folded) ||
        asksAgain.test(folded) ||
        goingBack.test(folded) ||
        /^(?:رجعها|رجعه|رجع) /.test(folded)
      )
        for (const word of words) declined.delete(word)
    }
    for (const word of words) previous.add(word)
    const mentions = cities(tokens).flatMap((m) => ('city' in m ? [m] : []))
    const roles = cityRoles(tokens, mentions)
    const here: Place[] = []
    for (const m of mentions) {
      const stands = standing(tokens, m, true)
      const held = live.some((c) => c.id === m.city)
      const gone = stands === 'no' || (stands === 'old' && held && changes.test(folded))
      if (gone && !startsThere(tokens, m.start)) {
        refused.add(m.city)
        live = live.filter((c) => c.id !== m.city)
        continue
      }
      const role = roles.get(m.start)
      const to =
        role === 'to' ||
        arrives.test(folded) ||
        (corrected.test(folded) && live.some((c) => c.role === 'to'))
      here.push({ id: m.city, role: role === 'from' ? 'from' : to ? 'to' : 'at' })
    }
    // A later city takes the place of an earlier one in the same part, or of any when the customer
    // asks for something else; both ends of a move stay, and so does either of two
    const restarts = asksAgain.test(folded) && !move.test(folded)
    const outdated = either.test(folded)
      ? []
      : live.filter(
          (old) =>
            !here.some((c) => c.id === old.id) && here.some((c) => restarts || c.role === old.role),
        )
    if (online.test(folded) && !here.length) outdated.push(...live)
    for (const old of outdated) replaced.add(old.id)
    live = [...live.filter((old) => !outdated.includes(old)), ...here]
    for (const c of here) {
      refused.delete(c.id)
      replaced.delete(c.id)
    }

    const found = amounts(tokens)
    // «من ٥٠٠ إلى ٨٠٠» is a range; the first figure is replaced only if it was the budget
    const standingAmounts = found.filter((a) => {
      const stands = standing(tokens, a)
      return !(
        stands === 'no' ||
        (stands === 'old' && money.includes(a.value) && changes.test(folded))
      )
    })
    for (const a of found) if (!standingAmounts.includes(a)) dropped.add(a.value)
    if (noBudget.test(folded)) {
      for (const value of money) dropped.add(value)
      money = []
    }
    if (newTopic.test(folded) || (outdated.length && asksAgain.test(folded))) {
      for (const value of money) setAside.add(value)
      money = []
    }
    let said = budgets(tokens, standingAmounts).map((a) => a.value)
    // «ميزانيتي ٣٠٠» ثم «لا خلها ٥٠٠»: the correction carries no budget word of its own
    const [only] = standingAmounts
    if (
      !said.length &&
      money.length &&
      correction.test(folded) &&
      standingAmounts.length === 1 &&
      only!.value >= 100 &&
      // «خله ٦٠٠» beside a budget of 300,000 is a size, not money
      money.some((v) => only!.value >= v / 10 && only!.value <= v * 10) &&
      (only!.end === tokens.length - 1 || currency.test(tokens[only!.end + 1] ?? ''))
    )
      said = [only!.value]
    if (said.length) {
      for (const value of money) if (!said.includes(value)) dropped.add(value)
      money = said
      for (const value of said) {
        dropped.delete(value)
        setAside.delete(value)
      }
    }
    heard.push({ tokens: written, money: said })
    last = { folded, cities: mentions.length, numbers: standingAmounts.map((a) => a.value) }
  }
  // «نرجع للكهربائي» brings the first request's values back; what was refused stays refused
  const returning = goingBack.test(last.folded) && !last.cities
  const staleCities = new Set([...refused, ...(returning ? [] : replaced)])
  for (const c of live) staleCities.delete(c.id)
  const staleNumbers = new Set([...dropped, ...(returning ? [] : setAside)])
  for (const value of [...money, ...last.numbers]) staleNumbers.delete(value)
  const details = staleDetails(heard, returning)
  // A figure the customer still counts by is not the old budget
  for (const d of details.live) if (d.kind === 'count') staleNumbers.delete(Number(d.value))
  return { cities: staleCities, numbers: staleNumbers, details, declined }
}

/** The query without the words that name a stale city or amount. */
export function withoutStale(query: string, turns: readonly string[], stale = staleValues(turns)) {
  if (
    !stale.declined.size &&
    !stale.cities.size &&
    !stale.numbers.size &&
    !stale.details.stale.length
  )
    return query
  const words = query.split(/\s+/).filter(Boolean)
  const said = detailWords(words, stale.details)
  const kept: string[] = []
  for (let i = 0; i < words.length; i++) {
    if (said.has(i) || (stale.declined.size && stale.declined.has(tokenize(words[i]!).join(' ')))) {
      if (/^(?:مو|مب|مش|موب|not)$/iu.test(kept.at(-1) ?? '')) kept.pop()
      continue
    }
    // «خميس مشيط» is one city in two words
    const size = [2, 1].find((n) => {
      const tokens = tokenize(words.slice(i, i + n).join(' '))
      const [city] = cities(tokens)
      return (
        !!city &&
        'city' in city &&
        city.start === 0 &&
        city.end === tokens.length - 1 &&
        stale.cities.has(city.city)
      )
    })
    if (size) {
      i += size - 1
      continue
    }
    const tokens = tokenize(words[i]!)
    const numbers = amounts(tokens)
    // «S24» is a name, not the figure 24
    const bare = tokens.slice(0, numbers[0]?.start).every((t) => /^[بلو]$/.test(t))
    if (numbers.length === 1 && bare && stale.numbers.has(numbers[0]!.value)) continue
    kept.push(words[i]!)
  }
  return kept.join(' ')
}
