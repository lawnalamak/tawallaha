/**
 * Which end of a trip each city was written as. A city is saved as an origin or a destination only
 * when the words around it say so, or leave nothing else it could be.
 */
import { asksReversal, endOf, type End } from './route.js'
import { fold } from './target.js'
import { list } from './words.js'

export type { End }
export { asksReversal, endOf }
/**
 * 'at' is a place something is in, and 'loc' a Bengali ending that can also mean «to»; 'old' is an
 * end being replaced.
 */
export type Role = End | 'at' | 'loc' | 'old' | undefined
export type Placed = { city: number; role: Role }

const set = (words: string) => new Set(list(words).map(fold))
const beforeFrom = set('من ومن from pickup origin الانطلاق انطلاق التحميل')
const beforeTo = set(
  'الى إلى لين حتى لحد يوصل يوصله توصله وصله اوصله ودوه وديه اوديه نوديه يروح اروح رايح متوجه ' +
    'to towards into destination الوجهة وجهة وجهتي',
)
const beforeAt = set('في ب بـ in at داخل')
const afterFrom = set('سے से থেকে')
const afterTo = set('تک तक পর্যন্ত کو को')
const afterAt = set('میں में তে')
const skipped = set('مدينة حي منطقة city the district of')
const toNames = set('وجهة الوجهة وجهتي destination dropoff التسليم')
const fromNames = set('الانطلاق انطلاق التحميل pickup origin')
const arrow = new Set(['-', '>', '→', '←'])

type Span = { start: number; end: number }

/** The role of each city mention; `spans` are the cities found in `tokens`, in reading order. */
export function roles(
  tokens: readonly string[],
  spans: readonly Span[],
  isCity: (w: string) => boolean,
) {
  const found: Role[] = spans.map(({ start, end }) => {
    const own = tokens[start]!.replace(/^و/, '')
    // «للرياض», «لجدة», «بالدمام»
    if (/^(?:لل|عال)/.test(own) || (/^ل/.test(own) && isCity(own.slice(1)))) return 'to'
    let i = start - 1
    // «لحي الملقا»
    if (/^ل/.test(tokens[i] ?? '') && skipped.has(tokens[i]!.slice(1))) return 'to'
    while (skipped.has(tokens[i] ?? '')) i--
    const before = tokens[i] ?? ''
    const after = tokens[end + 1] ?? ''
    if (afterFrom.has(after)) return 'from'
    if (afterTo.has(after)) return 'to'
    if (beforeFrom.has(before)) return 'from'
    if (beforeTo.has(before)) return 'to'
    if (/^بال/.test(own) || (/^ب/.test(own) && isCity(own.slice(1)))) return 'at'
    if (beforeAt.has(before) || afterAt.has(after)) return 'at'
    // Bengali marks the place on the word itself
    if (/[\u0980-\u09ff](?:ে|য|তে)$/.test(tokens[end]!)) return 'loc'
  })
  // «خل وجهة العفش مكة»: the end is named a few words before the city
  spans.forEach((span, k) => {
    if (found[k]) return
    const since = tokens.slice(k ? spans[k - 1]!.end + 1 : 0, span.start)
    if (since.some((t) => toNames.has(t))) found[k] = 'to'
    else if (since.some((t) => fromNames.has(t))) found[k] = 'from'
  })
  spans.forEach((span, k) => {
    const next = spans[k + 1]
    if (!next) return
    const between = tokens.slice(span.end + 1, next.start)
    // «الرياض - جدة», "Jeddah → Riyadh"
    if (between.length && between.every((t) => arrow.has(t)) && !found[k] && !found[k + 1]) {
      found[k] = between.includes('←') ? 'to' : 'from'
      found[k + 1] = between.includes('←') ? 'from' : 'to'
    }
    // «غير الوجهة من الرياض للدمام»: the first is what is being replaced
    if (found[k] !== 'from' || found[k + 1] !== 'to' || between.length > 1) return
    const earlier = tokens.slice(0, span.start)
    if (earlier.some((t) => toNames.has(t))) found[k] = 'old'
    else if (earlier.some((t) => fromNames.has(t))) {
      found[k] = 'old'
      found[k + 1] = 'from'
    }
  })
  return found
}

/** True when the words let this city be that end. */
export function supports(end: End, city: number, placed: readonly Placed[]) {
  const mine = placed.filter((p) => p.city === city)
  if (mine.some((p) => p.role === end)) return true
  const unmarked = (p: Placed) => !p.role || p.role === 'at' || p.role === 'loc'
  // «أنا بالرياض» says where someone is, not where something is to go
  const fits = mine.filter((p) => unmarked(p) && (end === 'from' || p.role !== 'at'))
  // Something else already is that end, or two places could be it
  if (!fits.length || placed.some((p) => p.role === end)) return false
  if (new Set(placed.filter(unmarked).map((p) => p.city)).size > 1) return false
  const other: End = end === 'from' ? 'to' : 'from'
  if (placed.some((p) => p.role === other && p.city !== city)) return true
  // «سيارتي تعطلت في جدة» is where it starts
  return end === 'from' && fits.some((p) => p.role === 'at')
}

const notPlaces = set('من الى إلى from to في ب عن على on at the of مدينة حي منطقة city district')

/** The words the text marks as an end of a trip: «من النرجس», «للملقا». */
export function markedWords(tokens: readonly string[]) {
  return tokens.flatMap((word, i) => {
    if (notPlaces.has(word) || /^\d/.test(word)) return []
    const [role] = roles(tokens, [{ start: i, end: i }], () => false)
    return role === 'from' || role === 'to' ? [{ word, role, at: i }] : []
  })
}

export const placeQuestions = {
  from: [
    'من أي حي أو موقع؟',
    'From which area or address?',
    'کس علاقے سے؟',
    'किस इलाके से?',
    'কোন এলাকা থেকে?',
  ],
  to: [
    'إلى أي حي أو موقع؟',
    'To which area or address?',
    'کس علاقے تک؟',
    'किस इलाके तक?',
    'কোন এলাকায়?',
  ],
}

export const endQuestions = {
  from: ['من أي مدينة؟', 'From which city?', 'کس شہر سے؟', 'किस शहर से?', 'কোন শহর থেকে?'],
  to: ['إلى أي مدينة؟', 'To which city?', 'کس شہر تک؟', 'किस शहर तक?', 'কোন শহরে?'],
}

/** The one end our last question asked for, if it asked for exactly one. */
export function askedEnd(history: readonly { role: string; text: string }[]): End | undefined {
  const last = history.at(-1)
  if (last?.role !== 'assistant') return
  const has = (end: End) =>
    [...endQuestions[end], ...placeQuestions[end]].some((q) => last.text.includes(q))
  return has('from') === has('to') ? undefined : has('from') ? 'from' : 'to'
}
