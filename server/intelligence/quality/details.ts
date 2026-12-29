/**
 * A change may only save the day, hour or place the customer asked for. The words and the saved
 * value are read the same way and compared; a replaced or negated one does not count, what was
 * asked and not saved counts as a mismatch, and anything with two readings is asked about.
 */
import {
  askedEnd,
  asksReversal,
  endOf,
  markedWords,
  roles,
  supports,
  type Placed,
} from './direction.js'
import { isMoment, moments, todayIn, type Moment } from './moments.js'
import { fold } from './target.js'
import { offered, onlyNew, segmentsOf, source, standing, withoutExcluded } from './values.js'
import type { Change, Request, Said } from './values.js'
import { digits, list, tokenize } from './words.js'

const CITIES = [
  'الرياض|riyadh|ریاض|रियाद|রিয়াদ',
  'جدة|jeddah|jedda|jiddah|جدہ|जेद्दा|জেদ্দা',
  'مكة|مكة المكرمة|makkah|mecca|مکہ|मक्का|মক্কা',
  'المدينة المنورة|madinah|medina|مدینہ|मदीना|মদিনা',
  'الدمام|dammam|دمام|दम्माम|দাম্মাম',
  'الخبر|khobar|al khobar',
  'الظهران|dhahran',
  'الطائف|الطايف|taif',
  'تبوك|tabuk',
  'أبها|abha',
  'خميس مشيط|khamis mushait',
  'بريدة|buraydah|buraidah',
  'عنيزة|unaizah',
  'حائل|حايل|hail',
  'جازان|جيزان|jazan|jizan',
  'نجران|najran',
  'الأحساء|الهفوف|al ahsa|ahsa|hofuf',
  'الجبيل|jubail',
  'ينبع|yanbu',
  'القطيف|qatif',
  'الخرج|al kharj|kharj',
  'الباحة|al baha|baha',
  'عرعر|arar',
  'سكاكا|sakaka',
  'دبي|dubai',
  'أبوظبي|أبو ظبي|abu dhabi',
  'الكويت|kuwait',
  'الدوحة|doha',
  'المنامة|manama',
  'مسقط|muscat',
  'القاهرة|cairo',
  'القنفذة|qunfudhah',
  'القويعية|quwayiyah',
  'المجمعة|majmaah',
  'رماح|rumah',
  'الليث|al lith',
  'المخواة|makhwah',
  'الأفلاج|aflaj',
  'الخرمة|khurmah',
  'حفر الباطن|hafr al batin',
  'الخفجي|khafji',
  'رأس تنورة|ras tanura',
  'بقيق|abqaiq',
  'الدوادمي|dawadmi',
  'الرس|rass',
  'الزلفي|zulfi',
  'وادي الدواسر',
  'رابغ|rabigh',
  'صبيا|sabya',
  'سيهات|saihat',
  'طبرجل|tabarjal',
  'إسطنبول|istanbul',
  'تبليسي|tbilisi',
  'أنقرة|ankara',
  'طرابزون|trabzon',
  'لندن|london',
  'باريس|paris',
  'روما|rome',
  'بيروت|beirut',
  'الشارقة|sharjah',
  'صلالة|salalah',
  'الدار البيضاء|casablanca',
].flatMap((names, city) => names.split('|').map((name) => ({ city, words: tokenize(name) })))
CITIES.sort((a, b) => b.words.length - a.words.length)

// «بالرياض», «لجدة», «والدمام», জেদ্দায়
const spellings = (token: string) => {
  const front = [token, token.replace(/^و/, '')]
  front.push(front[1]!.replace(/^[بلف](?=.{3})/, ''), front[1]!.replace(/^(?:لل|عال)/, 'ال'))
  return [...front, ...front.map((t) => t.replace(/(?:য|তে|ে|র)$/, ''))]
}

const isCityWord = (word: string) => CITIES.some((c) => c.words.length === 1 && c.words[0] === word)

// «مو من جدة», «بدل من الرياض»: turned down, unlike a plain «من جدة»
const refused = /^(?:مو|مب|مش|ليس|بدل|بدال|عن|not|instead)$/
/** «من جدة» reads as something being replaced; for the ends of a trip it is where it starts. */
export const startsThere = (tokens: readonly string[], start: number) =>
  /^(?:و)?(?:من|from)$/.test(tokens[start - 1] ?? '') && !refused.test(tokens[start - 2] ?? '')

/** The role of every city in the text, keyed by where it starts. */
export function cityRoles(tokens: string[], found: readonly { start: number; end: number }[]) {
  const each = roles(tokens, found, isCityWord)
  return new Map(found.map((span, i) => [span.start, each[i]]))
}

type Mention = { start: number; end: number } & ({ city: number } | Moment)

export function cities(tokens: string[]): Mention[] {
  const found: Mention[] = []
  for (let i = 0; i < tokens.length; i++) {
    const front = spellings(tokens[i]!)
    const hit = CITIES.find(
      (c) =>
        front.includes(c.words[0]!) &&
        c.words.slice(1).every((word, k) => spellings(tokens[i + k + 1] ?? '').includes(word)),
    )
    if (!hit) continue
    found.push({ city: hit.city, start: i, end: i + hit.words.length - 1 })
    i += hit.words.length - 1
  }
  return found
}

/** The city a saved value names, when that is all it says. */
export function cityOf(value: string) {
  const tokens = tokenize(value).filter((t) => t !== 'مدينه' && t !== 'city')
  const [first] = cities(tokens)
  return first && 'city' in first && first.start === 0 && first.end === tokens.length - 1
    ? first.city
    : undefined
}

const placeKey =
  /city|district|neighbou?rhood|location|area|region|address|street|مدينه|مدينة|حي|موقع|منطق|عنوان|شارع/i
export const isPlace = (key: string, value: string) =>
  cityOf(value) !== undefined || (placeKey.test(key) && !/^[\d\s.]+(?:m2|م)?$/.test(value))

// A district has no list to check against: its own words must be in the message
const bare = (token: string) =>
  token.replace(/^و/, '').replace(/^(?:بال|لل|عال|فال|ال|ب|ل)(?=.{3})/, '')
export const nameOf = (value: string) =>
  tokenize(value)
    .filter((t) => !list('حي district').includes(t))
    .map(bare)
export function occurrences(tokens: string[], words: string[]) {
  return words.length
    ? tokens.flatMap((_, i) =>
        words.every((word, k) => bare(tokens[i + k] ?? '') === word)
          ? [{ start: i, end: i + words.length - 1 }]
          : [],
      )
    : []
}

/** The words of a district or address saved as an end of a trip, without any city in it. */
export function placeWords(value: string) {
  const tokens = tokenize(value)
  const named = new Set(cities(tokens).flatMap((c) => tokens.slice(c.start, c.end + 1)))
  const rest = tokens.filter((t) => !named.has(t) && !/^[\d.]+$/.test(t))
  return nameOf(rest.join(' '))
}

/**
 * Whether the texts support a district as that end: 'no' when they never wrote it, 'turned' when
 * they wrote it as the other end or nothing says which it is.
 */
export function placeEnd(
  end: 'from' | 'to',
  words: string[],
  texts: readonly string[],
  wanted?: 'from' | 'to',
) {
  for (const text of texts) {
    const tokens = tokenize(text)
    const found = occurrences(tokens, words)
    if (!found.length) continue
    const each = roles(tokens, found, () => false).map((role) =>
      wanted && (!role || role === 'at' || role === 'loc') ? wanted : role,
    )
    if (each.includes(end)) return 'ok'
    const other = end === 'from' ? 'to' : 'from'
    if (each.includes(other)) return 'turned'
    // «في النرجس» is where it starts, and an unmarked end is what the marked one leaves
    if (end === 'from' && each.includes('at')) return 'ok'
    return markedWords(tokens).some((m) => m.role === other) ? 'ok' : 'turned'
  }
  return 'no'
}

/** The model's «2026-12-27T17:00:00+03:00» as the reader expects it; another zone is not ours. */
export function plainValue(value: string) {
  const text = fold(value)
    .replace(/(\d{4}-\d{2}-\d{2})t(?=\d)/, '$1 ')
    .replace(/(\d{1,2}:\d{2}):\d{2}(?:\.\d+)?/, '$1')
    .replace(/(\d{1,2}:\d{2})\+03:?00$/, '$1')
  return /\d:\d{2}\s*(?:z|[+-]\d{2})/.test(text) ? undefined : text
}

const sameHour = (a: Moment, b: Moment) =>
  a.kind === 'hour' &&
  b.kind === 'hour' &&
  (a.hour === undefined
    ? b.hour === undefined && !!a.period && a.period === b.period
    : a.hour === b.hour && a.minute === b.minute)
export const same = (a: Moment, b: Moment) =>
  a.kind === 'day' ? b.kind === 'day' && !!a.date && a.date === b.date : sameHour(a, b)

const periodOnly = (m: Moment) => m.kind === 'hour' && m.hour === undefined && !!m.period

/** «العصر» as an answer to «الصبح أو العصر؟» completes the hour written before. */
function answered(message: string, history: readonly Said[], today: string) {
  const last = history.at(-1)
  const said = moments(tokenize(message), today)
  if (!said.length || !said.every(periodOnly)) return message
  if (last?.role !== 'assistant' || !/[?؟]/.test(last.text)) return message
  const before = [...history].reverse().find((turn) => turn.role === 'user')?.text ?? ''
  const open = moments(tokenize(before), today).some(
    (m) => m.kind === 'hour' && m.hour === undefined && !m.period,
  )
  return open ? `${before} ${message}` : message
}

/** «لا العكس»: one request's two ends change places and nothing else does. */
function swapped(message: string, open: readonly Request[], changes: readonly Change[]) {
  if (changes.length !== 1 || !asksReversal(message) || cities(tokenize(message)).length)
    return false
  const current = open.find((r) => r.id === changes[0]!.taskId)?.constraints ?? {}
  const at = (values: Record<string, unknown>, end: 'from' | 'to') => {
    const hit = Object.entries(values).find(([key]) => endOf(key) === end)
    if (!hit) return undefined
    const value = String(hit[1])
    return cityOf(value) ?? (placeWords(value).join(' ') || undefined)
  }
  const next = changes[0]!.constraints
  const from = at(current, 'from')
  const to = at(current, 'to')
  return (
    Object.keys(next).every((key) => endOf(key)) &&
    from !== undefined &&
    to !== undefined &&
    at(next, 'from') === to &&
    at(next, 'to') === from
  )
}

/**
 * True when a change saves a day, hour or place the customer did not write for that request, or
 * drops one that was asked for. `recorded` holds what goes into new requests from the same message
 * and `others` names those requests, so that what was written for them is left to them.
 */
export function misstatedDetail(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  changes: readonly Change[],
  recorded: readonly Record<string, string>[],
  now: string,
  others: readonly Request[] = [],
): boolean {
  const entries = changes.flatMap((c) => Object.entries(c.constraints))
  const moving = entries.some(([key, value]) => isMoment(key, String(value)))
  const districts = entries.flatMap(([key, value]) =>
    endOf(key) && cityOf(String(value)) === undefined ? [placeWords(String(value))] : [],
  )
  const placing = districts.length > 0 || entries.some(([key, v]) => isPlace(key, String(v)))
  // An update that saves nothing must not be answered as done
  const empty = changes.length > 0 && !entries.length
  if (!moving && !placing && !empty) return false

  if (swapped(message, open, changes)) return false

  const today = todayIn(now)
  const has = (text: string) => {
    const tokens = tokenize(text)
    return (
      moments(tokens, today).length > 0 ||
      cities(tokens).length > 0 ||
      districts.some((words) => occurrences(tokens, words).length > 0)
    )
  }
  const text = withoutExcluded(source(answered(message, history, today), history, open, has), open)
  const tokens = tokenize(text)
  const all: Mention[] = [...moments(tokens, today), ...cities(tokens)]
  const owners = segmentsOf(tokens, [...open, ...others], all)
  const kindOf = (m: Mention) => ('city' in m ? 'city' : m.kind)
  const sorted = [...all].sort((a, b) => a.start - b.start)
  // Two days, hours or cities offered as alternatives
  if (
    sorted.some((m, i) =>
      sorted.slice(i + 1).some((n) => kindOf(m) === kindOf(n) && offered(tokens, m, n)),
    )
  )
    return true

  // For «from» and «to», «من» says where it starts and a bare answer takes the end we asked for
  const ends = cityRoles(
    tokens,
    sorted.filter((m) => 'city' in m),
  )
  const directed = entries.some(([key]) => endOf(key))
  const wanted = askedEnd(history)
  if (wanted)
    for (const [start, role] of ends)
      if (!role || role === 'at' || role === 'loc') ends.set(start, wanted)
  const stated = sorted.filter((m) => {
    const was = standing(tokens, m, 'city' in m)
    if (ends.get(m.start) === 'old') return false
    return !was || (was === 'old' && directed && 'city' in m && startsThere(tokens, m.start))
  })
  // «فني اليوم»: a day word that is part of a request's name, beside the day being asked for
  const names = new Set(open.flatMap((r) => tokenize(r.goal)))
  const days = stated.filter((m) => !('city' in m) && m.kind === 'day')
  const good = stated.filter(
    (m) =>
      !(days.length > 1 && days.includes(m) && m.start === m.end && names.has(tokens[m.start]!)),
  )
  const bound = new Set(good.flatMap((m) => owners(m.start)))
  const used = new Set<Mention>()
  const optional = new Set<Mention>()

  for (const { taskId, constraints } of changes) {
    const current = open.find((r) => r.id === taskId)?.constraints ?? {}
    const beside = (start: number) =>
      bound.has(taskId) ? owners(start).includes(taskId) : !owners(start).length || !bound.size
    const mine = good.filter((m) => beside(m.start))
    const times = mine.filter((m): m is Mention & Moment => !('city' in m))
    const places = mine.filter((m): m is Mention & { city: number } => 'city' in m)
    // The city the request already has may be there to say which request
    const savedCities = Object.values(current).map((v) => cityOf(String(v)))
    const placed: Placed[] = places.map((p) => ({ city: p.city, role: ends.get(p.start) }))
    // What the request says after the change must agree with every end that was written
    const merged = Object.entries({ ...current, ...constraints })
    const turned = placed.some(({ city, role }) => {
      if (role !== 'from' && role !== 'to') return false
      const same = merged.filter(
        ([key, v]) => endOf(key) === role && cityOf(String(v)) !== undefined,
      )
      return same.length > 0 && !same.some(([, v]) => cityOf(String(v)) === city)
    })
    if (turned) return true
    places.filter((p) => savedCities.includes(p.city)).forEach((p) => optional.add(p))
    // A saved «اليوم» meant the day it was written, so only figures are still reliable
    const saved = Object.entries(current)
      .filter(([key, value]) => isMoment(key, String(value)) && /\d/.test(digits(String(value))))
      .flatMap(([, value]) => moments(tokenize(plainValue(String(value)) ?? ''), today, true))

    for (const [key, raw] of Object.entries(constraints)) {
      const value = String(raw)
      const unchanged = current[key] === raw
      if (isMoment(key, value)) {
        const written = plainValue(value)
        if (written === undefined) return true
        const wanted = moments(tokenize(written), today, true)
        for (const want of wanted) {
          const hits = times.filter((m) => same(want, m))
          hits.forEach((m) => used.add(m))
          if (hits.length || unchanged) continue
          // Repeating what is saved is fine while the customer named nothing else of its kind
          const kept = saved.some((s) => same(want, s)) && !times.some((m) => m.kind === want.kind)
          if (!kept) return true
        }
        // «مرن»: nothing to compare, so the words themselves must be there
        if (!wanted.length && !unchanged && !occurrences(tokens, nameOf(value)).length) return true
      } else if (endOf(key) && cityOf(value) === undefined && placeWords(value).length) {
        const own = occurrences(tokens, placeWords(value)).some(
          (spot) => owners(spot.start).includes(taskId) || beside(spot.start),
        )
        if (
          !unchanged &&
          (!own || placeEnd(endOf(key)!, placeWords(value), [text], wanted) !== 'ok')
        )
          return true
      } else if (isPlace(key, value)) {
        const city = cityOf(value)
        if (city !== undefined) {
          const hits = places.filter((p) => p.city === city)
          hits.forEach((p) => used.add(p))
          if (!hits.length && !unchanged) return true
          const end = endOf(key)
          if (end && !unchanged && !supports(end, city, placed)) return true
        } else {
          const spots = occurrences(tokens, nameOf(value)).filter(
            (spot) =>
              !standing(tokens, spot, true) &&
              (owners(spot.start).includes(taskId) || beside(spot.start)),
          )
          if (!unchanged && !spots.length) return true
          // «طريق مكة» is a street: the city in its name was not asked for
          places
            .filter((p) => spots.some((s) => p.start >= s.start && p.end <= s.end))
            .forEach((p) => used.add(p))
        }
      }
    }
  }

  // What goes into a new request from the same message is recorded there
  for (const value of recorded.flatMap((c) => Object.values(c).map(String))) {
    const city = cityOf(value)
    const wanted = moments(tokenize(plainValue(value) ?? ''), today, true)
    for (const m of good)
      if ('city' in m ? m.city === city : wanted.some((w) => same(w, m))) used.add(m)
  }

  // Everything that was asked for must have been saved somewhere
  const hourSaved = [...used].some((m) => !('city' in m) && m.kind === 'hour')
  return good.some((m) => {
    if (used.has(m) || optional.has(m) || onlyNew(owners(m.start), others)) return false
    if ('city' in m) return placing || empty
    if (m.kind === 'hour' && periodOnly(m) && hourSaved) return false
    return moving || empty
  })
}
