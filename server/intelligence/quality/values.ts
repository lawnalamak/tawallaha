/**
 * A change may only carry numbers the customer wrote. Amounts are read from digits and number words,
 * and an amount that is negated, replaced, offered as an alternative or written for another request
 * does not count. Anything that cannot be matched is asked about.
 */
import { exceptions, fold, isKept, subjects } from './target.js'

type Request = { id: string; goal: string; constraints: Record<string, string> }
export type Change = { taskId: string; constraints: Record<string, string> }
type Said = { role: 'user' | 'assistant'; text: string }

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
const negators = new Set(fold('لا مو مب مش ما ليس not no never dont').split(' '))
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

const negatedChange = /^(?:ت(?:خل|حط|سو|غير|عدل)|change$|set$|make$|update$)/
const digits = (text: string) =>
  text.replace(/[٠-٩۰-۹०-९০-৯]/g, (d) => {
    const code = d.charCodeAt(0)
    const zero = [0x660, 0x6f0, 0x966, 0x9e6].find((z) => code >= z && code <= z + 9)!
    return String(code - zero)
  })
const read = (text: string) =>
  digits(fold(text))
    .replace(/(\d)[,٬،](?=\d{3}(?!\d))/g, '$1')
    .replace(/٫/g, '.')
    .replace(/don't/g, 'dont')

const tokenize = (text: string) =>
  read(text).match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+|[^\s\p{L}\p{M}\d]/gu) ?? []

/** A number word, allowing «و» «ب» «ل» «ال» in front of it. */
function known(token: string) {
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
function amounts(tokens: string[]) {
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
function standing(tokens: string[], { start, end }: Amount): 'old' | 'no' | undefined {
  let next = end + 1
  while (currency.has(tokens[next] ?? '')) next++
  if (after.has(tokens[next] ?? '')) return 'no'
  if (tokens.slice(next, next + 3).some((t) => afterReplaced.has(t))) return 'old'
  for (let i = start - 1; i >= 0 && i >= start - 3; i--) {
    const token = tokens[i]!
    if (currency.has(token)) continue
    if (/^[^\p{L}\d]/u.test(token)) return
    // «مو الفني الي ٣٠» sets the technician aside, not the amount; «لا تغيرها الي ٣٠» does
    if (token === 'الي' || token === 'to') {
      if (!tokens.slice(Math.max(0, i - 3), i).some((t) => negatedChange.test(t))) return
    }
    if (limit.has(token)) return
    if (negators.has(token)) return 'no'
    // In «اقل من» and «لا تزيد عن» the «من» belongs to the limit
    if (replaced.has(token)) return limit.has(tokens[i - 1] ?? '') ? undefined : 'old'
    // «خلها ٢٠» asks for it; «لا تخليها ٣٠» does not
    if (/^و?(?:خل|حط|سو|غير|عدل)/.test(token)) return
  }
}

type Written = { amount: Amount; standing: 'old' | 'no' | undefined; owners: string[] }

/** Each amount with the requests named beside it. */
function written(message: string, open: readonly Request[]) {
  const tokens = tokenize(message)
  const list = amounts(tokens)
  const segments: { from: number; to: number; ids: string[]; kept: boolean }[] = []
  let from = 0
  let carried: string[] = []
  let previous: string[] = []
  const cut = (to: number) => {
    const text = tokens.slice(from, to).join(' ')
    const named = [...subjects(text, open).ids]
    const kept = isKept(text)
    const has = list.some((a) => a.start >= from && a.start < to)
    const ids = named.length ? [...new Set([...carried, ...named])] : previous
    if (!kept) {
      // «الشقة والفني ميزانيتهم»: names without a number wait for the one that follows
      carried = has ? [] : ids
      previous = ids
    }
    segments.push({ from, to, ids, kept })
    from = to
  }
  tokens.forEach((token, i) => {
    const inside = list.some((a) => i > a.start && i <= a.end)
    if (inside || i === from) return
    if (/^[.,،؛;!?؟۔।]$/.test(token) || and.has(token) || (/^و/.test(token) && !known(token)))
      if (!(token === 'و' && known(tokens[i + 1] ?? ''))) cut(i)
  })
  cut(tokens.length)
  const said: Written[] = list.map((amount) => ({
    amount,
    standing: standing(tokens, amount),
    owners: segments.find((s) => amount.start >= s.from && amount.start < s.to)!.ids,
  }))
  const alternative = said.some((s, i) => {
    const next = said[i + 1]
    return next && tokens.slice(s.amount.end + 1, next.amount.start).some((t) => or.has(t))
  })
  return { tokens, said, alternative }
}

// «بعد ٣ ايام» counts from today; it is not the day of the month
const later = new Set(fold('بعد خلال in after').split(' '))
const phone = (token: string) => /^0\d{8,}$/.test(token)

/** The text whose numbers this answer is allowed to use. */
function source(message: string, history: readonly Said[], open: readonly Request[]) {
  if (amounts(tokenize(message)).length) return message
  const last = history.at(-1)
  if (last?.role !== 'assistant' || !/[?؟]/.test(last.text)) return message
  const answer = tokenize(message)
  // "Yes" takes the number we offered; naming the request takes the one the customer had written
  if (answer.some((t) => yes.has(t)) && !answer.some((t) => negators.has(t))) return last.text
  if (!subjects(fold(message), open).ids.size || isKept(fold(message))) return message
  const before = [...history].reverse().find((turn) => turn.role === 'user')
  return `${message} ، ${before?.text ?? ''}`
}

/** A request left out by «ما عدا», «مو الفني» or «الفني لا» neither owns a number nor negates it. */
function withoutExcluded(text: string, open: readonly Request[]) {
  const drop = (match: string, noun: string) => (subjects(noun, open).ids.size ? ' , ' : match)
  return exceptions(fold(text))
    .rest.replace(/(?<![\p{L}])(?:مو|ليس|not)(?: the)? ([\p{L}\p{M}]+)/gu, drop)
    .replace(/([\p{L}\p{M}]+) (?:لا|خله|خلها)\s*$/u, drop)
}

/** True when a change carries a number the customer did not write for that request. */
export function misstatedValue(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  changes: readonly Change[],
): boolean {
  if (!changes.length) return false
  const text = withoutExcluded(source(message, history, open), open)
  const { tokens, said, alternative } = written(text, open)
  const good = said.filter((s) => s.standing !== 'no' && !phone(tokens[s.amount.start]!))
  const used = new Set<Written>()
  const bound = new Set(good.filter((s) => !s.standing).flatMap((s) => s.owners))
  for (const { taskId, constraints } of changes) {
    const current = open.find((r) => r.id === taskId)?.constraints ?? {}
    // Amounts written beside this request; otherwise those written beside none
    const mine = good.filter((s) =>
      bound.has(taskId) ? s.owners.includes(taskId) : !s.owners.length || bound.size === 0,
    )
    for (const [key, value] of Object.entries(constraints)) {
      const parts = amounts(tokenize(String(value)))
      const take = (number: number) => {
        const hit = mine.filter((s) => s.amount.value === number)
        hit.forEach((s) => used.add(s))
        return hit
      }
      if (current[key] === value) {
        parts.forEach((p) => take(p.value))
        continue
      }
      if (!parts.length) continue
      const clock = /^(\d{1,2}):(\d{2})/.exec(digits(String(value)))
      const date = /^\d{4}-\d{2}-(\d{2})/.exec(digits(String(value)))
      if (clock) {
        const [hour, minutes] = [Number(clock[1]), Number(clock[2])]
        const hours = [...take(hour), ...take(hour % 12), ...take((hour % 12) + 0.5)]
        const spoken = minutes === 0 || take(minutes).length
        const half = minutes === 30 && tokens.some((t) => part.has(t.replace(/^و/, '')))
        if (!hours.length || !(spoken || half)) return true
      } else if (date) {
        // «بكره» leaves no number to check; a day the customer wrote must be the day saved
        const days = mine.filter(
          (s) =>
            !s.standing && s.amount.value <= 31 && !later.has(tokens[s.amount.start - 1] ?? ''),
        )
        if (days.length && !take(Number(date[1])).length) return true
      } else {
        for (const { value: number } of parts) {
          const hit = take(number)
          // «من ٣٠ الى ٢٠»: the first is only right as one end of a range
          if (!hit.some((s) => !s.standing || parts.length > 1)) return true
        }
      }
    }
  }
  // Two amounts offered as alternatives, or an amount of money that no change recorded
  if (alternative && used.size < good.length) return true
  return good.some((s) => !s.standing && s.amount.value >= 1000 && !used.has(s))
}
