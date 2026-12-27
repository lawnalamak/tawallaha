/**
 * A change may only carry numbers the customer wrote. Amounts are read from digits and number words,
 * and an amount that is negated, replaced, offered as an alternative or written for another request
 * does not count. Anything that cannot be matched is asked about.
 */
import { isMoment, moments, todayIn } from './moments.js'
import { exceptions, fold, isKept, isProvider, subjects, withTopics } from './target.js'
import { spots } from './places.js'
import { digits, tokenize } from './words.js'

export type Request = { id: string; goal: string; constraints: Record<string, string> }
export type Change = { taskId: string; constraints: Record<string, string> }
export type Said = { role: 'user' | 'assistant'; text: string }

const words = (entries: [number, string][]) =>
  new Map(
    entries.flatMap(([value, list]) =>
      fold(list)
        .split(' ')
        .map((word) => [word, value] as const),
    ),
  )
const small = words([
  [1, 'واحد one'],
  [2, 'اثنين اثنان ثنتين two'],
  [3, 'ثلاث ثلاثه تلات تلاته three'],
  [4, 'اربع اربعه four'],
  [5, 'خمس خمسه five'],
  [6, 'ست سته six'],
  [7, 'سبع سبعه seven'],
  [8, 'ثمان ثمانيه ثمانه eight'],
  [9, 'تسع تسعه nine'],
  [10, 'عشر عشره ten دس दस দশ'],
  [20, 'عشرين twenty بیس बीस বিশ'],
  [30, 'ثلاثين تلاتين thirty تیس तीस ত্রিশ'],
  [40, 'اربعين forty چالیس चालीस চল্লিশ'],
  [50, 'خمسين fifty پچاس पचास পঞ্চাশ'],
  [60, 'ستين sixty ساٹھ साठ ষাট'],
  [70, 'سبعين seventy ستر सत्तर সত্তর'],
  [80, 'ثمانين تمانين eighty اسی अस्सी আশি'],
  [90, 'تسعين ninety نوے नब्बे নব্বই'],
  [2, 'غرفتين حمامين دورين'],
  [200, 'ميتين مئتين'],
  [300, 'ثلاثميه ثلاثمئه ثلاثمائه'],
  [400, 'اربعميه اربعمئه اربعمائه'],
  [500, 'خمسميه خمسمئه خمسمائه'],
  [600, 'ستميه ستمئه ستمائه'],
  [700, 'سبعميه سبعمئه سبعمائه'],
  [800, 'ثمانميه ثمانمئه ثمانمائه'],
  [900, 'تسعميه تسعمئه تسعمائه'],
])
const hundred = words([[100, 'ميه مايه مئه مائه hundred سو सौ']])
const scale = words([
  [1000, 'الف الاف k thousand ہزار हजार হাজার'],
  [100_000, 'لاکھ लाख লাখ'],
  [1_000_000, 'مليون ملايين million'],
])
const couple = words([
  [2000, 'الفين'],
  [2_000_000, 'مليونين'],
])
const part = words([
  [0.5, 'نص نصف half'],
  [0.25, 'ربع quarter'],
])
const negators = new Set(
  fold('لا مو مب مش ما ليس ماهو ماهي مهو موب مهوب ماني not no never dont').split(' '),
)
const replaced = new Set(fold('من from بدل بدال عن instead was كان كانت').split(' '))
const after = new Set(fold('نہیں مت नहीं मत না নয়').split(' '))
const afterReplaced = new Set(fold('جگہ بجائے जगह बजाय বদলে').split(' '))
// «ما تتعدي ٣٠», «اقل من ٣٠», "no more than 30": a limit, not a refusal of the amount
const limit = new Set(
  fold(
    'تتعدي يتعدي تتجاوز يتجاوز تزيد يزيد تزود تطلع اقل اكثر فوق تحت حدود than under over max',
  ).split(' '),
)
const currency = new Set(fold('ريال ر sar rs روپے रुपये টাকা').split(' '))
const or = new Set(fold('او ولا or یا या বা নাকি').split(' '))
const and = new Set(fold('and اور और আর এবং').split(' '))
const yes = new Set(
  fold('ايه اي اوكي تمام نعم يب yes ok okay sure ہاں जी हां हाँ হ্যাঁ ঠিক').split(' '),
)

const negatedChange = /^(?:ت(?:خل|حط|سو|غير|عدل)|change$|set$|make$|update$|move$)/
// What a negation can say of a city: that it is not wanted there, not sent there, not lived in.
// «ما يبرد بجدة» and «مو بارد بجدة» negate something else, and the city stands.
const ofPlace = new Set(
  fold(
    'في ب ل من الي مدينه حي منطقه انا احنا حنا نحن هو هي ابي ابغي ابغا ابيه ابيها ابغاها اريد اريده اريدها ' +
      'ودي نبي تبي تبيها نبيها احتاج محتاج لازم عندي عندنا ساكن ساكنين موجود متواجد يوجد عاد صرت صار كان ' +
      'يكون تكون يصير تصير ينفع يصلح ترسل ارسل ترسلون نرسل توديه توديها تنقل انقل تنقله ينقل تروح نروح ' +
      'in at to for the within inside it me my us do want need going live living based located send serve ' +
      'deliver move use be راح بيكون ابغاه ابغيها اشتغل اخدم نخدم longer anymore',
  ).split(' '),
)
/** A number word, allowing «و» «ب» «ل» «ال» in front of it. */
export function known(token: string) {
  const tries = [token, token.replace(/^و/, '')]
  tries.push(tries[1]!.replace(/^(?:لل|ب|ل)?(?:ال)?/, ''))
  for (const word of tries) {
    for (const [kind, table] of Object.entries({ small, hundred, scale, couple, part })) {
      const value = table.get(word)
      if (value !== undefined) return { kind, value }
    }
  }
}

type Amount = { value: number; start: number; end: number }

/** Numbers in reading order: «خمسه وعشرين الف» is 25000, «20 و 500» stays two numbers. */
export function amounts(tokens: string[]) {
  const found: Amount[] = []
  let at: (Amount & { rest: number; last: 'digit' | 'word' | 'scale' }) | undefined
  let fraction: { value: number; start: number } | undefined
  let joined = false
  const close = () => {
    if (at) found.push({ value: at.value, start: at.start, end: at.end })
    at = undefined
  }
  const open = (value: number, i: number, last: 'digit' | 'word' | 'scale') => {
    close()
    // What already carries its thousand or million is not multiplied again
    at = { value, rest: last === 'scale' ? 0 : value, start: fraction?.start ?? i, end: i, last }
  }
  tokens.forEach((token, i) => {
    if (token === 'و') return void (joined = !!at || !!fraction)
    const number = /^\d/.test(token) ? { kind: 'digit', value: Number(token) } : known(token)
    if (!number) {
      close()
      fraction = undefined
      joined = false
      return
    }
    const and = joined || (number.kind !== 'digit' && token.startsWith('و'))
    joined = false
    const { kind, value } = number
    if (kind === 'part') {
      // «مليون ونص» adds half a million; «نص مليون» is half of one
      if (at && and && at.last === 'scale') {
        const unit = at.value >= 1_000_000 ? 1_000_000 : at.value >= 100_000 ? 100_000 : 1000
        at.value += value * unit
        at.end = i
      } else {
        close()
        fraction = { value, start: i }
      }
      return
    }
    if (kind === 'couple') {
      open(value, i, 'scale')
    } else if (kind === 'scale') {
      if (!at) open((fraction?.value ?? 1) * value, i, 'scale')
      else {
        const head = at.value - at.rest
        at.value = head + at.rest * value
        at.rest = 0
        at.last = 'scale'
        at.end = i
      }
    } else if (kind === 'hundred' && at && !and && at.rest > 0 && at.rest < 10) {
      at.value += at.rest * 99
      at.rest *= 100
      at.end = i
    } else if (
      at &&
      and &&
      // «الف و500» is one number, «٣٠ الف و ٣ غرف» is two
      (at.last === 'scale' ? value >= 100 && value < 1000 : kind !== 'digit')
    ) {
      // units, tens and hundreds of one number
      at.value += value
      at.rest += value
      at.last = 'word'
      at.end = i
    } else open(value, i, kind === 'digit' ? 'digit' : 'word')
    fraction = undefined
  })
  close()
  // «من ٢٠ الى ٣٠ الف»: the thousand belongs to both ends
  for (let i = 0; i + 1 < found.length; i++) {
    const [low, high] = [found[i]!, found[i + 1]!]
    const between = tokens.slice(low.end + 1, high.start).join(' ')
    const unit = [1_000_000, 1000].find((u) => high.value >= u)
    if (unit && low.value < high.value / unit && /^(?:و|الي|to|-)$/.test(between)) low.value *= unit
  }
  return found
}

/** 'old' is the value being replaced, 'no' one that was turned down. */
export function standing(
  tokens: string[],
  { start, end }: { start: number; end: number },
  place = false,
): 'old' | 'no' | undefined {
  let next = end + 1
  while (currency.has(tokens[next] ?? '')) next++
  if (after.has(tokens[next] ?? '')) return 'no'
  if (tokens.slice(next, next + 3).some((t) => afterReplaced.has(t))) return 'old'
  // For a city the word right after the negation says what is negated
  const denies = (i: number) =>
    !place || i + 1 === start || ofPlace.has(tokens[i + 1]!) || negatedChange.test(tokens[i + 1]!)
  for (let i = start - 1; i >= 0 && i >= start - (place ? 4 : 3); i--) {
    const token = tokens[i]!
    // «ما انا ساكن في جده» is one word longer; only its negation is looked for that far
    if (i === start - 4) return negators.has(token) && denies(i) ? 'no' : undefined
    if (currency.has(token)) continue
    if (/^[^\p{L}\d]/u.test(token)) return
    // «مو الفني الي ٣٠» sets the technician aside, not the amount; «لا تغيرها الي ٣٠» does
    if (token === 'الي' || token === 'to') {
      if (!tokens.slice(Math.max(0, i - 3), i).some((t) => negatedChange.test(t))) return
    }
    if (limit.has(token)) return
    if (negators.has(token)) return denies(i) ? 'no' : undefined
    // In «اقل من» and «لا تزيد عن» the «من» belongs to the limit
    if (replaced.has(token)) return limit.has(tokens[i - 1] ?? '') ? undefined : 'old'
    // «خلها ٢٠» asks for it; «لا تخليها ٣٠» does not
    if (/^و?(?:خل|حط|سو|غير|عدل)/.test(token)) return
  }
  // «لا تخلي موعد الفني بكرة»: the verb was refused, however far the value is from it
  for (let i = start - 1; i > 0; i--) {
    const token = tokens[i]!
    if (/^[^\p{L}\d#]/u.test(token) || /^و?(?:خل|حط|سو|غير|عدل)/.test(token)) return
    if (negatedChange.test(token) && negators.has(tokens[i - 1]!)) return 'no'
  }
}

/** The requests named beside each stretch of the message; `spans` are never cut apart. */
export function segmentsOf(
  tokens: string[],
  open: readonly Request[],
  spans: readonly { start: number; end: number }[],
) {
  const requests = withTopics(open)
  const segments: { from: number; to: number; ids: string[] }[] = []
  let from = 0
  let carried: string[] = []
  let previous: string[] = []
  const cut = (to: number) => {
    const text = tokens.slice(from, to).join(' ')
    // «وسباك» names the plumber as much as «سباك» does
    const joined = tokens.slice(from, to).flatMap((t) => (/^و.{3}/.test(t) ? [t.slice(1)] : []))
    const named = [...subjects([text, ...joined].join(' '), requests).ids]
    const kept = isKept(text)
    const has = spans.some((a) => a.start >= from && a.start < to)
    const ids = named.length ? [...new Set([...carried, ...named])] : previous
    if (!kept) {
      // «الشقة والفني ميزانيتهم»: names without a number wait for the one that follows
      // A stretch that names nothing, such as the comma before «و», hands nothing on
      if (has) carried = []
      else if (named.length) carried = ids
      previous = ids
    }
    segments.push({ from, to, ids })
    from = to
  }
  // «… بكرة سباك»: a provider named after details starts a stretch with nothing in between
  const newProvider = (token: string, i: number) => {
    if (!isProvider(token)) return false
    const before = tokens.slice(from, i)
    const here = subjects(before.join(' '), requests).ids
    const ids = [...subjects(token, requests).ids]
    if (!here.size || !ids.length || ids.some((id) => here.has(id))) return false
    return spans.some((a) => a.start >= from && a.start < i) || spots(before, [], []).length > 0
  }
  tokens.forEach((token, i) => {
    const inside = spans.some((a) => i > a.start && i <= a.end)
    if (inside || i === from) return
    if (newProvider(token, i)) {
      cut(i)
      carried = []
      return
    }
    if (/^[.,،؛;!?؟۔।]$/.test(token) || and.has(token) || (/^و/.test(token) && !known(token)))
      if (!(token === 'و' && known(tokens[i + 1] ?? ''))) cut(i)
  })
  cut(tokens.length)
  return (start: number) => segments.find((s) => start >= s.from && start < s.to)?.ids ?? []
}

export const offered = (tokens: string[], a: { end: number }, b: { start: number }) =>
  tokens.slice(a.end + 1, b.start).some((t) => or.has(t))

/** Written beside new requests and beside nothing else. */
export const onlyNew = (owners: readonly string[], others: readonly Request[]) =>
  owners.length > 0 && owners.every((id) => others.some((r) => r.id === id))

type Written = { amount: Amount; standing: 'old' | 'no' | undefined; owners: string[] }

/** Each amount with the requests named beside it. Days and hours are not amounts. */
function written(message: string, open: readonly Request[], today: string) {
  const tokens = tokenize(message)
  for (const { start, end } of moments(tokens, today))
    for (let i = start; i <= end; i++)
      if (/^\d/.test(tokens[i]!) || known(tokens[i]!)) tokens[i] = '#'
  const list = amounts(tokens)
  const owners = segmentsOf(tokens, open, list)
  const said: Written[] = list.map((amount) => ({
    amount,
    standing: standing(tokens, amount),
    owners: owners(amount.start),
  }))
  const alternative = said.some((s, i) => {
    const next = said[i + 1]
    return next && offered(tokens, s.amount, next.amount)
  })
  return { tokens, said, alternative }
}

export const phone = (token: string) => /^0\d{8,}$/.test(token)

/**
 * The text whose words this answer is allowed to use; `has` says whether a text carries the kind of
 * value being checked.
 */
export function source(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  has: (text: string) => boolean,
) {
  if (has(message)) return message
  const last = history.at(-1)
  if (last?.role !== 'assistant' || !/[?؟]/.test(last.text)) return message
  const answer = tokenize(message)
  // "Yes" takes the value we offered; naming the request takes the one the customer had written
  if (answer.some((t) => yes.has(t)) && !answer.some((t) => negators.has(t))) return last.text
  if (!subjects(fold(message), open).ids.size || isKept(fold(message))) return message
  const before = [...history].reverse().find((turn) => turn.role === 'user')
  return `${message} ، ${before?.text ?? ''}`
}

/** A request left out by «ما عدا», «مو الفني» or «الفني لا» neither owns a number nor negates it. */
export function withoutExcluded(text: string, open: readonly Request[]) {
  const drop = (match: string, noun: string) => (subjects(noun, open).ids.size ? ' , ' : match)
  return exceptions(fold(text))
    .rest.replace(/(?<![\p{L}])(?:مو|ليس|not)(?: the)? ([\p{L}\p{M}]+)/gu, drop)
    .replace(/([\p{L}\p{M}]+) (?:لا|خله|خلها)\s*$/u, drop)
}

/**
 * True when a change carries a number the customer did not write for that request. Days and hours
 * are checked apart, in details.ts. Numbers written for the `others`, new requests, are theirs.
 */
export function misstatedValue(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  changes: readonly Change[],
  now: string,
  others: readonly Request[] = [],
): boolean {
  if (!changes.length) return false
  const hasAmount = (text: string) => amounts(tokenize(text)).length > 0
  const text = withoutExcluded(source(message, history, open, hasAmount), open)
  const { tokens, said, alternative } = written(text, [...open, ...others], todayIn(now))
  const good = said.filter(
    (s) => s.standing !== 'no' && !phone(tokens[s.amount.start]!) && !onlyNew(s.owners, others),
  )
  const used = new Set<Written>()
  const bound = new Set(good.filter((s) => !s.standing).flatMap((s) => s.owners))
  for (const { taskId, constraints } of changes) {
    const current = open.find((r) => r.id === taskId)?.constraints ?? {}
    // Amounts written beside this request; otherwise those written beside none
    const mine = good.filter((s) =>
      bound.has(taskId) ? s.owners.includes(taskId) : !s.owners.length || bound.size === 0,
    )
    for (const [key, value] of Object.entries(constraints)) {
      if (isMoment(key, String(value))) continue
      const parts = amounts(tokenize(digits(String(value))))
      const take = (number: number) => {
        const hit = mine.filter((s) => s.amount.value === number)
        hit.forEach((s) => used.add(s))
        return hit
      }
      if (current[key] === value) {
        parts.forEach((p) => take(p.value))
        continue
      }
      for (const { value: number } of parts) {
        const hit = take(number)
        // «من ٣٠ الى ٢٠»: the first is only right as one end of a range
        if (!hit.some((s) => !s.standing || parts.length > 1)) return true
      }
    }
  }
  // Two amounts offered as alternatives, or an amount of money that no change recorded
  if (alternative && used.size < good.length) return true
  return good.some((s) => !s.standing && s.amount.value >= 1000 && !used.has(s))
}
