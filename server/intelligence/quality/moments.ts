/**
 * Days and hours as the customer or the model wrote them. Days are resolved against today in
 * Riyadh. Whatever could mean two things is left without a value, so that it is asked about.
 */
import { list, tokenize } from './words.js'

const ZONE = 'Asia/Riyadh'

/** YYYY-MM-DD in Riyadh, whatever the server's own zone is. */
export const todayIn = (now: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date(now))
export const TIMEZONE = ZONE

export type Period = 'am' | 'noon' | 'pm' | 'night'
type Span = { start: number; end: number }
export type Moment = Span &
  (
    | { kind: 'day'; date: string | undefined }
    // hour is 0-23 and set only when the words leave one reading; period alone has no minute
    | { kind: 'hour'; hour: number | undefined; minute: number; period: Period | undefined }
    | { kind: 'vague' }
  )

const DAY = 86_400_000
const at = (date: string) => Date.parse(`${date}T00:00:00Z`)
const plus = (date: string, days: number) =>
  new Date(at(date) + days * DAY).toISOString().slice(0, 10)
/** The date, or nothing for a day that does not exist. */
function dated(year: number, month: number, day: number) {
  const text = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const time = at(text)
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text ? undefined : text
}

type Table<T> = { words: string[]; value: T }[]
const table = <T>(entries: [T, string][]): Table<T> =>
  entries
    .flatMap(([value, phrases]) =>
      phrases.split('|').map((phrase) => ({ words: tokenize(phrase), value })),
    )
    .sort((a, b) => b.words.length - a.words.length)

/** The longest phrase of the table that starts at token i. */
function take<T>(entries: Table<T>, tokens: string[], i: number) {
  return entries.find((e) => e.words.every((word, k) => tokens[i + k] === word))
}

const relative = table<number>([
  [2, 'بعد بكرة|بعد باكر|بعد غد|بعد الغد|day after tomorrow|the day after tomorrow|پرسوں|परसों|পরশু'],
  [1, 'بكرة|بكرا|باكر|غدا|الغد|tomorrow|tmrw|کل|कल|আগামীকাল|কাল|কালকে'],
  [0, 'اليوم|today|آج|आज|আজ|আজকে'],
  [-1, 'امس|البارحة|yesterday'],
])
const tonight = table<number>([[0, 'الليلة|tonight']])
const weekdays = table<number>([
  [0, 'الاحد|sunday|اتوار|रविवार|इतवार|রবিবার'],
  [1, 'الاثنين|الاتنين|monday|پیر|सोमवार|সোমবার'],
  [2, 'الثلاثاء|الثلوث|tuesday|منگل|मंगलवार|মঙ্গলবার'],
  [3, 'الاربعاء|الربوع|wednesday|بدھ|बुधवार|বুধবার'],
  [4, 'الخميس|thursday|جمعرات|गुरुवार|বৃহস্পতিবার'],
  [5, 'الجمعة|friday|جمعہ|शुक्रवार|শুক্রবার'],
  [6, 'السبت|saturday|سنیچر|शनिवार|শনিবার'],
])
const coming = table<true>([[true, 'الجاي|الجاية|القادم|القادمة|المقبل|الياي']])
const months = table<number>([
  [1, 'يناير|january|jan|جنوری|जनवरी|জানুয়ারি'],
  [2, 'فبراير|february|feb|فروری|फरवरी|ফেব্রুয়ারি'],
  [3, 'مارس|march|مارچ|मार्च|মার্চ'],
  [4, 'ابريل|april|اپریل|अप्रैल|এপ্রিল'],
  [5, 'مايو|may|مئی|मई|মে'],
  [6, 'يونيو|june|جون|जून|জুন'],
  [7, 'يوليو|july|جولائی|जुलाई|জুলাই'],
  [8, 'اغسطس|august|aug|اگست|अगस्त|আগস্ট'],
  [9, 'سبتمبر|september|sep|ستمبر|सितंबर|সেপ্টেম্বর'],
  [10, 'اكتوبر|october|oct|اکتوبر|अक्टूबर|অক্টোবর'],
  [11, 'نوفمبر|november|nov|نومبر|नवंबर|নভেম্বর'],
  [12, 'ديسمبر|december|dec|دسمبر|दिसंबर|ডিসেম্বর'],
])
const vague = table<true>([
  [
    true,
    'او بعده|او بعدها|او قبله|او قبلها|or later|or after|الاسبوع الجاي|الاسبوع القادم|الاسبوع المقبل|نهاية الاسبوع|الويكند|الشهر الجاي|الشهر القادم|next week|next month|weekend|بعد شوي|بعد شوية|اگلے ہفتے|अगले हफ्ते|পরের সপ্তাহে',
  ],
])
const periods = table<Period>([
  ['am', 'الصبح|صبح|صباحا|صباح|الصباح|الفجر|am|morning|in the morning|सुबह|সকাল|সকালে'],
  ['noon', 'الظهر|ظهرا|ظهر|noon|دوپہر|दोपहर|দুপুর|দুপুরে'],
  [
    'pm',
    'العصر|عصرا|المغرب|مساء|المساء|المسا|مسا|pm|afternoon|evening|in the afternoon|in the evening|شام|शाम|বিকাল|বিকেল|বিকালে|বিকেলে|সন্ধ্যা|সন্ধ্যায়',
  ],
  ['night', 'بالليل|الليل|ليلا|العشاء|العشا|at night|night|رات|रात|রাত|রাতে'],
])
const hourWords = table<number>([
  [1, 'واحدة|وحدة|الواحدة|one|ایک|एक|একটা'],
  [2, 'ثنتين|اثنتين|الثانية|two|دو|दो|দুইটা'],
  [3, 'ثلاث|ثلاثة|تلاتة|الثالثة|three|تین|तीन|তিন'],
  [4, 'اربع|اربعة|الرابعة|four|چار|चार|চার'],
  [5, 'خمس|خمسة|الخامسة|five|پانچ|पांच|পাঁচ'],
  [6, 'ست|ستة|السادسة|six|چھ|छह|ছয়'],
  [7, 'سبع|سبعة|السابعة|seven|سات|सात|সাত'],
  [8, 'ثمان|ثمانية|ثمانه|الثامنة|eight|آٹھ|आठ|আট'],
  [9, 'تسع|تسعة|التاسعة|nine|نو|नौ|নয়'],
  [10, 'عشر|عشرة|العاشرة|ten|دس|दस|দশ'],
  [11, 'احدعش|احدى عشر|الحادية عشر|eleven|گیارہ|ग्यारह|এগারো'],
  [12, 'اثنعش|اثنا عشر|الثانية عشر|twelve|بارہ|बारह|বারো'],
])
const clockWords = table<true>([[true, 'الساعة|ساعة|at|oclock']])
const clockAfter = table<true>([[true, "oclock|o ' clock|بجے|बजे|টা|টায়|টার"]])
const fraction = table<number>([
  [30, 'ونص|ونصف|و نص|و نصف|thirty'],
  [15, 'وربع|و ربع'],
  [20, 'وثلث|و ثلث'],
  [-15, 'الا ربع'],
  [-20, 'الا ثلث'],
])
// A number followed by one of these is not an hour
const unit = new Set(
  list(
    'الف الاف ريال يوم ايام غرف غرفه اسبوع اسابيع شهر ساعات دقيقه دور days day rooms sar thousand weeks k floor',
  ),
)
const dayLead = new Set(list('يوم تاريخ بتاريخ date the'))
// «صباح الخير» and "good morning" greet; they set no hour
const greeted = new Set(list('الخير النور الورد'))
const isNumber = (token: string | undefined): token is string => !!token && /^\d+$/.test(token)

/** The hour a number and its period stand for; nothing when two hours would fit. */
export function onClock(hour: number, period: Period | undefined, written24: boolean) {
  if (hour > 23) return
  if (hour === 0 || hour > 12) {
    if (period === 'am' && hour > 12) return
    return hour
  }
  if (period === 'am') return hour % 12
  if (period === 'pm') return (hour % 12) + 12
  if (period === 'noon')
    return hour === 12 ? 12 : hour <= 3 ? hour + 12 : hour >= 10 ? hour : undefined
  if (period === 'night') return hour === 12 ? 0 : hour <= 4 ? hour : hour + 12
  return written24 ? hour : undefined
}

/** The next date with this day of the month (and month), today included. */
function upcoming(today: string, day: number, month?: number) {
  const [year, current] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const tries =
    month === undefined
      ? [0, 1, 2].map((step) => {
          const index = current - 1 + step
          return dated(year + Math.floor(index / 12), (index % 12) + 1, day)
        })
      : [dated(year, month, day), dated(year + 1, month, day)]
  return tries.find((date) => date !== undefined && date >= today)
}

type Read = Moment | undefined

/** «2027-01-03», «3/1/2027», «٣ يناير ٢٠٢٧», "January 3rd", «يوم ٣». Day comes before month. */
function calendar(tokens: string[], i: number, today: string): Read {
  const day = (date: string | undefined, end: number): Moment => ({
    kind: 'day',
    // A day that has passed is not a day to book
    date: date !== undefined && date >= today ? date : undefined,
    start: i,
    end,
  })
  const [a, b, c, d, e] = tokens.slice(i, i + 5)
  if (isNumber(a) && a.length === 4 && b === '-' && isNumber(c) && d === '-' && isNumber(e))
    return day(dated(Number(a), Number(c), Number(e)), i + 4)
  if (isNumber(a) && a.length <= 2 && (b === '/' || b === '-') && isNumber(c) && c.length <= 2) {
    if (d === b && isNumber(e) && e.length === 4)
      return day(dated(Number(e), Number(c), Number(a)), i + 4)
    if (b === '/') return day(upcoming(today, Number(a), Number(c)), i + 2)
  }

  const lead = dayLead.has(tokens[i]!) ? 1 : 0
  let k = i + lead
  const year = (from: number) => {
    let n = from
    while (['،', ',', 'سنه', 'عام'].includes(tokens[n] ?? '')) n++
    return isNumber(tokens[n]) && /^20\d\d$/.test(tokens[n]!)
      ? { value: Number(tokens[n]), n }
      : null
  }
  const finish = (number: number, month: number, end: number) => {
    const written = year(end + 1)
    return written
      ? day(dated(written.value, month, number), written.n)
      : day(upcoming(today, number, month), end)
  }
  // Month first: "January 3"
  const first = take(months, tokens, k)
  if (first && isNumber(tokens[k + 1]) && Number(tokens[k + 1]) <= 31) {
    const end = ['st', 'nd', 'rd', 'th'].includes(tokens[k + 2] ?? '') ? k + 2 : k + 1
    return finish(Number(tokens[k + 1]), first.value, end)
  }
  if (!isNumber(tokens[k]) || Number(tokens[k]) < 1 || Number(tokens[k]) > 31) return
  const number = Number(tokens[k])
  if (['st', 'nd', 'rd', 'th'].includes(tokens[k + 1] ?? '')) k++
  let m = k + 1
  while (['من', 'شهر', 'of'].includes(tokens[m] ?? '')) m++
  const month = take(months, tokens, m)
  if (month) return finish(number, month.value, m)
  const counted = tokens[i] !== 'the' || k > i + lead
  if (lead && counted && !unit.has(tokens[k + 1] ?? '')) return day(upcoming(today, number), k)
}

/** «بعد ٣ ايام», "in 2 weeks"; hours and minutes from now are not a fixed time. */
function later(tokens: string[], i: number, today: string): Read {
  if (!['بعد', 'خلال', 'in', 'after'].includes(tokens[i]!)) return
  const [next, then] = [tokens[i + 1], tokens[i + 2]]
  const moment = (days: number, end: number): Moment => ({
    kind: 'day',
    date: plus(today, days),
    start: i,
    end,
  })
  if (next === 'يومين') return moment(2, i + 1)
  if (next === 'اسبوع') return moment(7, i + 1)
  if (next === 'اسبوعين') return moment(14, i + 1)
  if (next === 'ساعه' || next === 'ساعتين') return { kind: 'vague', start: i, end: i + 1 }
  if (!isNumber(next)) return
  if (['يوم', 'ايام', 'day', 'days'].includes(then ?? '')) return moment(Number(next), i + 2)
  if (['اسابيع', 'weeks'].includes(then ?? '')) return moment(Number(next) * 7, i + 2)
  if (['ساعه', 'ساعات', 'دقيقه', 'hours', 'minutes'].includes(then ?? ''))
    return { kind: 'vague', start: i, end: i + 2 }
}

function weekday(tokens: string[], i: number, today: string): Read {
  let k = i
  const next = tokens[k] === 'next'
  if (next || tokens[k] === 'يوم' || tokens[k] === 'on') k++
  const found = take(weekdays, tokens, k)
  if (!found) return
  let end = k + found.words.length - 1
  const follows = take(coming, tokens, end + 1)
  if (follows) end += follows.words.length
  // «الاثنين» on its own also means "both of them"
  if (found.value === 1 && k === i && !follows && tokens[k] === 'الاثنين') return
  const ahead = (found.value - new Date(at(today)).getUTCDay() + 7) % 7
  const date = ahead ? plus(today, ahead) : follows || next ? plus(today, 7) : undefined
  return { kind: 'day', date, start: i, end }
}

/** An hour with «الساعه», minutes or a part of the day around it. */
function clock(tokens: string[], i: number, value: boolean): Read {
  const led = take(clockWords, tokens, i)
  let k = i + (led ? led.words.length : 0)
  const before = take(periods, tokens, k)
  // «العصر الساعه ٥», «سुबह 5 बजे»
  if (before) k += before.words.length
  const again = before ? take(clockWords, tokens, k) : undefined
  if (again) k += again.words.length
  const word = take(hourWords, tokens, k)
  const hour = isNumber(tokens[k]) ? Number(tokens[k]) : word?.value
  if (hour === undefined || hour > 23) return
  let end = k + (word ? word.words.length - 1 : 0)
  let minute = 0
  let colon = false
  if (tokens[end + 1] === ':' && isNumber(tokens[end + 2])) {
    minute = Number(tokens[end + 2])
    end += 2
    colon = true
  }
  const part = take(fraction, tokens, end + 1)
  if (part) {
    minute = part.value
    end += part.words.length
  }
  const oclock = take(clockAfter, tokens, end + 1)
  if (oclock) end += oclock.words.length
  let after = take(periods, tokens, end + 1)
  const short = tokens[end + 1]
  // «٥ ص» and «٥ م» only where it is plainly a time
  if (!after && (led || colon) && (short === 'ص' || short === 'م'))
    after = { words: [short], value: short === 'ص' ? 'am' : 'pm' }
  if (after) end += after.words.length
  const period = after?.value ?? before?.value
  if (!led && !again && !colon && !oclock && !period && !value) return
  if (unit.has(tokens[end + 1] ?? '') || minute > 59) return
  let resolved = onClock(hour, period, value && colon)
  if (resolved !== undefined && minute < 0) resolved = (resolved + 23) % 24
  return {
    kind: 'hour',
    hour: resolved,
    minute: minute < 0 ? minute + 60 : minute,
    period,
    start: i,
    end,
  }
}

// «لبكره», «للخميس», «للساعه ٥»: the same words with «ل» in front
const fronted = new Set(
  tokenize(
    'بكره بكرا باكر غدا اليوم بعد الساعه ساعه الاحد الاثنين الثلاثاء الاربعاء الخميس الجمعه السبت الصبح العصر المغرب الظهر الليله',
  ),
)
function unprefixed(token: string) {
  const full = token.startsWith('لل') ? `ال${token.slice(2)}` : token.replace(/^ل/, '')
  return full !== token && fronted.has(full) ? full : token
}

/**
 * `value` reads a field the model wrote, where «17:00» is a 24-hour time and a bare number under a
 * time field is an hour.
 */
export function moments(written: string[], today: string, value = false): Moment[] {
  const tokens = written.map(unprefixed)
  const found: Moment[] = []
  for (let i = 0; i < tokens.length;) {
    const single = <T>(entries: Table<T>, make: (v: T, start: number, end: number) => Moment) => {
      const hit = take(entries, tokens, i)
      return hit ? make(hit.value, i, i + hit.words.length - 1) : undefined
    }
    const hit: Read =
      single(vague, (_, start, end) => ({ kind: 'vague', start, end })) ??
      later(tokens, i, today) ??
      single(relative, (days, start, end) => ({
        kind: 'day',
        date: days < 0 ? undefined : plus(today, days),
        start,
        end,
      })) ??
      single(tonight, (_, start, end) => ({ kind: 'day', date: today, start, end })) ??
      weekday(tokens, i, today) ??
      calendar(tokens, i, today) ??
      clock(tokens, i, value) ??
      // A greeting is skipped, and "am" alone is the verb
      (greeted.has(tokens[i + 1] ?? '') || tokens[i - 1] === 'good' || /^[ap]m$/.test(tokens[i]!)
        ? undefined
        : single(periods, (period, start, end) => ({
            kind: 'hour',
            hour: undefined,
            minute: 0,
            period,
            start,
            end,
          })))
    if (!hit) {
      i++
      continue
    }
    found.push(hit)
    // «الليله» is a day and the night of it
    if (hit.kind === 'day' && take(tonight, tokens, i))
      found.push({ kind: 'hour', hour: undefined, minute: 0, period: 'night', start: i, end: i })
    i = hit.end + 1
  }
  return found
}

const momentKey = /time|date|day|when|appointment|schedule|موعد|وقت|تاريخ|يوم|الساعه/i
// Counts and money stay with the amount check even when their name mentions a day
const amountKey = /budget|price|cost|rent|rooms|duration|days|count|ميزانيه|سعر|مده|غرف|عدد/i

/** True when a saved field holds a day or an hour. */
export function isMoment(key: string, value: string) {
  if (amountKey.test(key)) return false
  if (momentKey.test(key)) return true
  const tokens = tokenize(String(value))
  const found = moments(tokens, '2000-01-01')
  return found.length > 0 && found[0]!.start === 0 && found.at(-1)!.end === tokens.length - 1
}
