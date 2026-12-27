/**
 * A new request is held to the same rule as a change: a city, day, hour or amount is saved only when
 * the customer wrote it for that request. What fails is left out and asked for; the rest is kept.
 * The same words decide what a quote request may say.
 */
import {
  cities,
  cityOf,
  cityRoles,
  isPlace,
  nameOf,
  occurrences,
  placeEnd,
  placeWords,
  plainValue,
  same,
  startsThere,
} from './details.js'
import {
  askedEnd,
  endOf,
  endQuestions,
  markedWords,
  placeQuestions,
  supports,
  type Placed,
  type Role,
} from './direction.js'
import { endAt, spots, unfounded, wordsOf, written } from './places.js'
import { isMoment, moments, todayIn, type Moment } from './moments.js'
import { fold, isProvider, services, servicesIn, subjects, withTopics } from './target.js'
import { amounts, known, phone, standing, type Request, type Said } from './values.js'
import { list, tokenize } from './words.js'
import type { Missing } from '../contracts/index.js'

export type Gap = { goal?: string; kinds: Missing[] }

type Span = { start: number; end: number }
type Mention = Span &
  (
    | { kind: 'city'; city: number; role?: Role }
    | { kind: 'day' | 'hour'; moment: Moment }
    | { kind: 'amount'; value: number }
  )
type Read = { tokens: string[]; mentions: Mention[]; places: ReturnType<typeof spots> }

const key = (m: Mention) =>
  m.kind === 'city'
    ? `${m.city}`
    : m.kind === 'amount'
      ? `${m.value}`
      : m.moment.kind === 'day'
        ? `${m.moment.date}`
        : m.moment.kind === 'hour'
          ? `${m.moment.hour}:${m.moment.minute}:${m.moment.period}`
          : ''

function read(text: string, today: string): Read {
  const tokens = tokenize(text)
  const found: Mention[] = cities(tokens).flatMap((c) =>
    'city' in c ? [{ kind: 'city' as const, city: c.city, start: c.start, end: c.end }] : [],
  )
  const numbers = [...tokens]
  for (const moment of moments(tokens, today)) {
    const { start, end } = moment
    for (let i = start; i <= end; i++) if (/^\d/.test(numbers[i]!)) numbers[i] = '#'
    if (moment.kind !== 'vague') found.push({ kind: moment.kind, moment, start, end })
  }
  for (const { value, start, end } of amounts(numbers))
    if (!phone(tokens[start]!)) found.push({ kind: 'amount', value, start, end })
  const ends = cityRoles(tokens, found)
  for (const m of found) if (m.kind === 'city') m.role = ends.get(m.start)
  const towns = found.filter((m) => m.kind === 'city')
  const places = spots(tokens, found, towns)
  return { tokens, mentions: found.sort((a, b) => a.start - b.start), places }
}

// «من جدة», "from 20 to 30": where it starts, not what is being replaced
const stated = ({ tokens, mentions }: Read) =>
  mentions.filter((m) => {
    if (m.kind === 'city' && m.role === 'old') return false
    const was = standing(tokens, m, m.kind === 'city')
    const back = [m.start, m.start - 1, m.start - 2]
    return !was || (was === 'old' && back.some((i) => startsThere(tokens, i)))
  })

const placedIn = (mentions: readonly Mention[]): Placed[] =>
  mentions.flatMap((m) => (m.kind === 'city' ? [{ city: m.city, role: m.role }] : []))

/** The ends a model-written text gives a city that the customer did not give it. */
const turned = (text: string, allowed: Allowed, today: string) =>
  placedIn(read(text, today).mentions).flatMap(({ city, role }) =>
    (role === 'from' || role === 'to') && !supports(role, city, placedIn(allowed('city')))
      ? [role]
      : [],
  )

const rightNow = new Set(
  list('الحين الان هالحين حالا دحين now asap immediately ابھی अभी এখন').map(fold),
)
const moneyKey = /budget|price|cost|rent|amount|ميزاني|سعر|مبلغ|ايجار|إيجار/i
const countKey = /quantity|count|number|rooms|عدد|غرف|كمي/i
const filler = new Set(list('حي district في ب in at مدينه city ، , -').map(fold))

/** «17:00» in a text the model wrote is a 24-hour time. */
function exact(tokens: string[], moment: Moment, today: string): Moment {
  if (moment.kind !== 'hour' || moment.hour !== undefined) return moment
  const own = tokens.slice(moment.start, moment.end + 1)
  return own.includes(':') ? (moments(own, today, true)[0] ?? moment) : moment
}

/** What may be said: per kind, the mentions of the current message, else what `before` allows. */
type Allowed = (kind: Mention['kind']) => Mention[]

const fits = (want: Mention, allowed: Allowed) =>
  allowed(want.kind).some((m) =>
    want.kind === 'city'
      ? m.kind === 'city' && m.city === want.city
      : want.kind === 'amount'
        ? m.kind === 'amount' && m.value === want.value
        : 'moment' in m && same(want.moment, m.moment),
  )

type Context = {
  today: string
  urgent: boolean
  said: string[]
  wanted?: 'from' | 'to' | undefined
}

/** The mentions of a model-written text that the customer did not write. */
function wrong(text: string, allowed: Allowed, { today, urgent }: Context, money: boolean) {
  const { tokens, mentions } = read(text, today)
  return mentions
    .map((m) => ('moment' in m ? { ...m, moment: exact(tokens, m.moment, today) } : m))
    .filter((m) => {
      if (m.kind === 'amount' && !money && m.value < 1000) return false
      // «الحين» is today without naming a day
      if (urgent && m.kind === 'day' && m.moment.kind === 'day' && m.moment.date === today)
        return false
      return !fits(m, allowed)
    })
}

/** The kinds of a saved field that must be asked for, and what of it can still be saved. */
function field(name: string, value: string, allowed: Allowed, context: Context) {
  const { today, said } = context
  if (isMoment(name, value)) {
    const written = plainValue(value)
    if (written === undefined) return { kinds: ['day' as const] }
    const wanted = moments(tokenize(written), today, true)
    const bad: Missing[] = []
    let day: string | undefined
    for (const moment of wanted) {
      if (moment.kind === 'vague') continue
      const want: Mention = { kind: moment.kind, moment, start: 0, end: 0 }
      const now =
        context.urgent && moment.kind === 'day' && moment.date === today ? true : undefined
      if (now || fits(want, allowed)) day ||= moment.kind === 'day' ? moment.date : undefined
      else bad.push(want.kind)
    }
    // «مرن» has nothing to compare; it stands unless a day or hour was written instead
    if (!wanted.length && (allowed('day').length || allowed('hour').length))
      if (!said.some((t) => occurrences(tokenize(t), nameOf(value)).length))
        return { kinds: ['day' as const] }
    return bad.length ? { kinds: bad, keep: day } : { kinds: [] }
  }
  const money = moneyKey.test(name)
  const end = endOf(name)
  const city = cityOf(value)
  if (end && city !== undefined)
    return { kinds: supports(end, city, placedIn(allowed('city'))) ? [] : [end] }
  if (end && placeWords(value).length) {
    const fit = placeEnd(end, placeWords(value), said, context.wanted)
    const missing: Missing = end === 'from' ? 'pickup' : 'dropoff'
    return { kinds: fit === 'ok' ? [] : [missing] }
  }
  const kinds: Missing[] = [
    ...wrong(value, allowed, context, money).map((m) => m.kind),
    ...turned(value, allowed, today),
  ]
  if (!money && countKey.test(name)) {
    const written = allowed('amount').flatMap((m) => (m.kind === 'amount' ? [m.value] : []))
    const saved = amounts(tokenize(value)).map((a) => a.value)
    if (written.length && saved.some((n) => n < 1000 && !written.includes(n))) kinds.push('count')
  }
  // A district has no list: its own words must have been written
  if (isPlace(name, value) && cityOf(value) === undefined) {
    const words = tokenize(value)
    const named = cities(words)
    const own = nameOf(value).filter(
      (w, i) => !filler.has(w) && !named.some((c) => i >= c.start && i <= c.end),
    )
    if (own.some((w) => !said.some((t) => occurrences(tokenize(t), [w]).length)))
      kinds.push('place')
  }
  return { kinds }
}

/** The words of a model-written text that say where and that the customer did not write. */
function invented(text: string, said: readonly string[], today: string) {
  const { tokens, places } = read(text, today)
  const own = wordsOf(said.flatMap((t) => tokenize(t)))
  return places
    .filter((at) => !written(tokens[at]!, own))
    .map((at) => {
      const end = endAt(tokens, at)
      const kind: Missing = end === 'from' ? 'pickup' : end === 'to' ? 'dropoff' : 'place'
      return { start: at, end: at, kind }
    })
}

/** A model-written text without the places after «في» that the customer did not write. */
function founded(text: string, said: readonly string[], today: string) {
  const words = text.split(/\s+/).filter(Boolean)
  const owner: number[] = []
  words.forEach((word, i) => tokenize(word).forEach(() => owner.push(i)))
  const { tokens, mentions } = read(text, today)
  const towns = mentions.filter((m) => m.kind === 'city')
  const own = wordsOf(said.flatMap((t) => tokenize(t)))
  const dropped = new Set(unfounded(tokens, mentions, towns, own))
  const gone = new Set([...dropped].map((i) => owner[i]))
  if (!gone.size) return text
  // a comma on a word that is left out still separates what stays, unless it goes too
  const comma = (word: string, i: number) =>
    /[،,]$/.test(word) && !dropped.has(owner.lastIndexOf(i))
  const kept = words.flatMap((word, i) =>
    !gone.has(i) ? [word] : comma(word, i) ? [word.slice(-1)] : [],
  )
  return kept
    .join(' ')
    .replace(/ ([،,])/g, '$1')
    .replace(/(^[،,]+ *)|( *[،,]+$)/g, '')
}

/** The goal without the cities, districts, days and amounts that were not written. */
function cleaned(goal: string, allowed: Allowed, context: Context) {
  const words = goal.split(/\s+/).filter(Boolean)
  const owner: number[] = []
  words.forEach((word, i) => tokenize(word).forEach(() => owner.push(i)))
  let bad: Span[] = [
    ...wrong(goal, allowed, context, false),
    ...invented(goal, context.said, context.today),
  ]
  // A turned route cannot be repaired word by word: every city comes out of the name
  if (turned(goal, allowed, context.today).length)
    bad = [...bad, ...read(goal, context.today).mentions.filter((m) => m.kind === 'city')]
  const drop = new Set(bad.flatMap((m) => owner.slice(m.start, m.end + 1)))
  if (!drop.size) return goal
  const marker = /^(?:من|إلى|الى|حي|منطقة|from|to|سے|تک|से|तक|থেকে|পর্যন্ত|-|→)$/
  // «إلى حي …» goes with the name after it
  for (let size = 0; size !== drop.size;) {
    size = drop.size
    for (const i of [...drop])
      for (const k of [i - 1, i + 1]) if (marker.test(words[k] ?? '')) drop.add(k)
  }
  const kept = words.filter((_, i) => !drop.has(i))
  while (kept.length > 1 && /^(?:في|ب|in|at|on|يوم|الساعه|الساعة)$/.test(kept.at(-1)!)) kept.pop()
  return kept.join(' ')
}

/** One value when everything written of this kind agrees, otherwise nothing to borrow. */
const single = (mentions: Mention[]) => (new Set(mentions.map(key)).size === 1 ? mentions : [])

const userTexts = (history: readonly Said[]) =>
  history.filter((t) => t.role === 'user').map((t) => t.text)

/** The message before ours, when we had asked something that this one answers. */
function asked(history: readonly Said[]) {
  const last = history.at(-1)
  return last?.role === 'assistant' && /[?؟]/.test(last.text)
    ? (userTexts(history).at(-1) ?? '')
    : ''
}

const contextOf = (message: string, history: readonly Said[], now: string): Context => {
  const today = todayIn(now)
  const otherDay = read(message, today).mentions.some(
    (m) => m.kind === 'day' && m.moment.kind === 'day' && m.moment.date !== today,
  )
  return {
    today,
    wanted: askedEnd(history),
    urgent: !otherDay && tokenize(message).some((t) => rightNow.has(t)),
    said: [message, ...userTexts(history)],
  }
}

const savedValues = (open: readonly Request[]) =>
  open.flatMap((r) => Object.values(r.constraints).map(String))

type Created = { goal: string; constraints: Record<string, string> }

// Words that carry details and name nothing: a stretch made only of them continues the one before
const glue = new Set(
  list(
    'و ثم and اور और আর এবং من الى إلى في ب ل from to in at on يوم بتاريخ الساعة ساعة ريال ميزانيتي ميزانية ' +
      'بحدود حدود تقريبا سعودي لو سمحت مدينة حي the my budget is sar please مو مب not سے تک میں से तक में থেকে পর্যন্ত',
  ).map(fold),
)
const joiner = new Set(list('and اور और আর এবং ثم').map(fold))
const stop = /^[.,،؛;!?؟۔।\n]$/

/** The goal as a name to look for: without the cities it mentions. */
function nameIn(goal: string) {
  const words = tokenize(goal)
  const places = new Set(cities(words).flatMap((c) => words.slice(c.start, c.end + 1)))
  return goal
    .split(/\s+/)
    .filter((w) => !tokenize(w).some((t) => places.has(t)))
    .join(' ')
}

/**
 * Which requests each mention of the message was written for. The message is cut where one thought
 * ends; a stretch belongs to whatever it names, and one that names nothing goes to the single new
 * request the words never named.
 */
function attributed(current: Read, open: readonly Request[], news: readonly Request[]) {
  const { tokens, mentions } = current
  // A service nobody asked for here still owns what is written beside it
  const wanted = new Set([...open, ...news].flatMap((r) => servicesIn(r.goal)))
  const others = services.flatMap((group, i) =>
    wanted.has(group) ? [] : [{ id: `other:${i}`, goal: group.join(' '), constraints: {} }],
  )
  const requests = [...open, ...withTopics(news), ...others]
  const inside = (i: number) => mentions.some((m) => i > m.start && i <= m.end)
  const clear = new Set(current.places)
  const real = (ids: Set<string>) => [...ids].every((id) => !id.startsWith('other:'))
  const starts = [0]
  // Stretches with no «و» or comma between them: nothing is shared across such a cut
  const tight = new Set<number>()
  let named = new Set<string>()
  let detailed = false
  tokens.forEach((token, i) => {
    if (inside(i)) return
    const ids = subjects(token, requests).ids
    // «… بكرة المغسلة تسرب»: another request's name after details begins its own stretch
    const other =
      named.size > 0 &&
      ids.size > 0 &&
      ![...ids].some((d) => named.has(d)) &&
      (detailed || isProvider(token) || (real(ids) && real(named)))
    const broken = stop.test(token) || joiner.has(token) || (/^و.{2}/.test(token) && !known(token))
    if (i > 0 && (other || broken)) {
      if (!broken) tight.add(i)
      starts.push(i)
      named = new Set()
      detailed = false
    }
    if (ids.size) named = new Set([...named, ...ids])
    if (clear.has(i) || mentions.some((m) => m.start === i)) detailed = true
  })
  const pieces = starts.map((from, k) => {
    const to = starts[k + 1] ?? tokens.length
    const own = tokens.slice(from, to)
    const joined = own.flatMap((t) => (/^و.{3}/.test(t) ? [t.slice(1)] : []))
    const ids = [...subjects([...own, ...joined].join(' '), requests).ids]
    const bare =
      !ids.length &&
      own.every(
        (t, i) =>
          stop.test(t) ||
          glue.has(t) ||
          mentions.some((m) => from + i >= m.start && from + i <= m.end),
      )
    return { from, to, ids, bare, tight: tight.has(from) }
  })
  // «من جدة، للرياض»: details on their own continue what came before
  const merged: typeof pieces = []
  for (const piece of pieces) {
    const last = merged.at(-1)
    if (last && piece.bare) last.to = piece.to
    else if (last?.bare) Object.assign(last, { to: piece.to, ids: piece.ids, bare: false })
    else merged.push(piece)
  }
  const unnamed = news.filter((r) => !merged.some((p) => p.ids.includes(r.id)))
  const first = merged.findIndex((p) => p.ids.length)
  if (unnamed.length === 1 && first >= 0)
    merged.forEach((p, i) => {
      if (i > first && !p.ids.length) p.ids = [unnamed[0]!.id]
    })
  const owners = (start: number) => merged.find((p) => start >= p.from && start < p.to)?.ids ?? []
  const apart = new Set(
    merged.flatMap((p, i) => (p.tight ? [...p.ids, ...(merged[i - 1]?.ids ?? [])] : [])),
  )
  const mixed = merged.some((p) => p.ids.some((id) => id.startsWith('other:')))
  return { owners, apart, mixed }
}

/** What each new request may say, from the stretches of the message that are about it. */
function perRequest(
  current: Read,
  history: readonly Said[],
  open: readonly Request[],
  news: readonly Request[],
  today: string,
) {
  const { owners, apart, mixed } = attributed(current, open, news)
  const openOnly = (m: Mention) => {
    const by = owners(m.start)
    return by.length > 0 && by.every((id) => open.some((r) => r.id === id))
  }
  const usable = stated(current).filter((m) => !openOnly(m))
  const answering = stated(read(asked(history), today))
  const cityBefore = [...userTexts(history), ...savedValues(open)].flatMap((t) =>
    stated(read(t, today)).filter((m) => m.kind === 'city'),
  )
  const end = askedEnd(history)
  // A bare city answering «إلى أي مدينة؟» is the destination
  const answered = (m: Mention): Mention =>
    end && m.kind === 'city' && (!m.role || m.role === 'at' || m.role === 'loc')
      ? { ...m, role: end }
      : m

  const earlierTurns = userTexts(history).map((t) => {
    const turn = read(t, today)
    return { turn, owners: attributed(turn, open, news).owners }
  })
  const wordsFor = (turn: Read, owns: (i: number) => string[], id: string, all: boolean) =>
    turn.tokens.filter((_, i) => all || !owns(i).length || owns(i).includes(id)).join(' ')

  return news.map(({ id }) => {
    // A request with a city, day or district of its own takes none of another's
    const bare =
      !apart.has(id) &&
      !usable.some((m) => owners(m.start).includes(id)) &&
      !current.places.some((at) => owners(at).includes(id))
    const said = [
      wordsFor(current, owners, id, bare),
      ...earlierTurns.map(({ turn, owners }) => wordsFor(turn, owners, id, false)),
    ]
    const allowed: Allowed = (kind) => {
      const written = usable.filter((m) => m.kind === kind).map(answered)
      const own = written.filter((m) => owners(m.start).includes(id))
      // «أنا من جدة»: an end marked outside its stretch is still its own if no other can claim it
      const alone = news.length === 1 && !mixed
      const ends = written.filter(
        (m) =>
          m.kind === 'city' &&
          (m.role === 'from' || m.role === 'to') &&
          !own.includes(m) &&
          (alone || !owners(m.start).length),
      )
      if (own.length) return [...own, ...ends]
      if (written.length) {
        // One request alone: whatever is not another's is its own, such as a range
        if (news.length === 1 && !mixed) return written
        // Otherwise only what every request shares: «فني مكيف وسباك بجدة»
        return single(bare ? written : written.filter((m) => !owners(m.start).length))
      }
      const earlier = single(answering.filter((m) => m.kind === kind).map(answered))
      return earlier.length || kind !== 'city' ? earlier : single(cityBefore)
    }
    return { allowed, said }
  })
}

/** Each new request with only what may be saved, and what has to be asked about it. */
export function checkCreated(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  creates: readonly Created[],
  now: string,
) {
  const context = contextOf(message, history, now)
  const { today } = context
  const others = creates.map((op, i) => ({
    id: `new:${i}`,
    goal: nameIn(op.goal),
    constraints: {},
  }))
  const allow = perRequest(read(message, today), history, open, others, today)

  const results = creates.map((op, i) => {
    const { allowed, said } = allow[i]!
    const own = { ...context, said }
    const kinds: Missing[] = []
    const constraints: Record<string, string> = {}
    for (const [name, raw] of Object.entries(op.constraints)) {
      const checked = field(name, String(raw), allowed, own)
      if (!checked.kinds.length) constraints[name] = raw
      else if (checked.keep) constraints[name] = checked.keep
      kinds.push(...checked.kinds)
    }
    const goal = founded(cleaned(op.goal, allowed, own), said, today)
    kinds.push(...wrong(op.goal, allowed, own, false).map((m) => m.kind))
    kinds.push(...turned(op.goal, allowed, today))
    kinds.push(...invented(op.goal, said, today).map((m) => m.kind))
    return { goal, constraints, kinds: asksOnce(kinds) }
  })
  return { others, results }
}

/** «من أي مدينة؟» already asks for the city. */
const asksOnce = (kinds: readonly Missing[]) => {
  const all = [...new Set(kinds)]
  const ends = all.some((k) => k === 'from' || k === 'to')
  const spots = all.some((k) => k === 'pickup' || k === 'dropoff')
  return all.filter((k) => !(ends && k === 'city') && !(spots && k === 'place'))
}

/** The one city each turn names, to see where the customer changed it. */
const townsIn = (text: string, today: string) => [
  ...new Set(stated(read(text, today)).flatMap((m) => (m.kind === 'city' ? [m.city] : []))),
]

/**
 * The earlier turns whose words still say where, for a text about `kinds` of work: a later turn that
 * moves the request to another city leaves the places of the old one behind.
 */
function stillSaid(message: string, history: readonly Said[], kinds: unknown[], today: string) {
  const turns = [
    ...history.map((t, i) => ({ text: t.role === 'user' ? t.text : '', i })),
    { text: message, i: history.length },
  ]
  let last: number | undefined
  let from = 0
  for (const { text, i } of turns) {
    const its = servicesIn(text)
    // Another kind of work has its own city
    if (kinds.length && its.length && !its.some((s) => kinds.includes(s))) continue
    const towns = townsIn(text, today)
    if (!towns.length) continue
    if (towns.length === 1 && last !== undefined && towns[0] !== last) from = i
    last = towns.length === 1 ? towns[0] : undefined
  }
  return history.slice(from)
}

/**
 * A text built for a provider, held to what the customer wrote. A place after «في» that nobody wrote
 * is left out; whatever else it says beyond the customer's words is asked about.
 */
export function checkQuote(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  publicQuery: string,
  summary: string,
  now: string,
): { text: string; gaps: Missing[] } {
  const context = contextOf(message, history, now)
  const { today } = context
  const current = read(message, today)
  const earlier = [
    ...userTexts(history).flatMap((t) => stated(read(t, today))),
    ...open.flatMap((r) =>
      Object.entries(r.constraints).flatMap(([name, value]) => {
        const end = endOf(name)
        return stated(read(String(value), today)).map((m) =>
          m.kind === 'city' && end ? { ...m, role: end } : m,
        )
      }),
    ),
  ]

  /** The words the customer wrote that a place in `text` may come from. */
  const saidFor = (text: string) => {
    const own = { id: 'text', goal: nameIn(text), constraints: {} }
    const kinds = servicesIn(text)
    const towns = townsIn(text, today)
    // What a saved request says counts for a text about the same work in the same city
    const saved = open.flatMap((r) => {
      const its = servicesIn(r.goal)
      const city = cityOf(String(r.constraints.city ?? ''))
      const moved = city !== undefined && towns.length > 0 && !towns.includes(city)
      return !moved && (!kinds.length || !its.length || its.some((s) => kinds.includes(s)))
        ? [r.goal, ...Object.values(r.constraints).map(String)]
        : []
    })
    const since = stillSaid(message, history, kinds, today)
    return [...perRequest(current, since, [], [own], today)[0]!.said, ...saved]
  }

  const gapsIn = (text: string) => {
    const own = { id: 'text', goal: nameIn(text), constraints: {} }
    const mine = perRequest(current, history, [], [own], today)[0]!
    const written = stated(current)
    // Words that name no service cannot be told apart from the only one the message is about
    const whole = servicesIn(message).length < 2 && !servicesIn(text).length
    const allowed: Allowed = (kind) => {
      const now = written.filter((m) => m.kind === kind)
      if (!now.length) return earlier.filter((m) => m.kind === kind)
      return whole ? now : mine.allowed(kind)
    }
    const marks = markedWords(tokenize(message))
    const swapped = markedWords(tokenize(text)).flatMap(({ word, role }) => {
      const mine = marks.filter((m) => nameOf(m.word).join() === nameOf(word).join())
      const other = mine.length > 0 && !mine.some((m) => m.role === role)
      const missing: Missing = role === 'from' ? 'pickup' : 'dropoff'
      return other && cityOf(word) === undefined ? [missing] : []
    })
    return [
      ...wrong(text, allowed, context, false).map((m) => m.kind),
      ...turned(text, allowed, today),
      ...swapped,
      ...invented(text, saidFor(text), today).map((m) => m.kind),
    ]
  }

  const query = founded(publicQuery, saidFor(publicQuery), today)
  const text = founded(summary, saidFor(summary), today)
  const gaps = asksOnce([query, text].flatMap(gapsIn))
  // What was left out was the only word on where, and the customer never named a city
  const nowhere =
    text !== summary &&
    !townsIn(text, today).length &&
    !townsIn(message, today).length &&
    !earlier.some((m) => m.kind === 'city')
  return { text, gaps: !gaps.length && nowhere ? ['city'] : gaps }
}

const copy = {
  ar: {
    lead: 'قبل ما أكمل أبي أتأكد:',
    quote: (goal: string) => '«' + goal + '»: ',
    from: endQuestions.from[0]!,
    to: endQuestions.to[0]!,
    pickup: placeQuestions.from[0]!,
    dropoff: placeQuestions.to[0]!,
    city: 'أي مدينة؟',
    place: 'أي حي أو موقع؟',
    day: 'أي يوم؟',
    hour: 'أي ساعة، صباحاً أو مساءً؟',
    amount: 'كم المبلغ؟',
    count: 'كم العدد؟',
  },
  en: {
    lead: 'Before I go on, please confirm:',
    quote: (goal: string) => '“' + goal + '”: ',
    from: endQuestions.from[1]!,
    to: endQuestions.to[1]!,
    pickup: placeQuestions.from[1]!,
    dropoff: placeQuestions.to[1]!,
    city: 'Which city?',
    place: 'Which area?',
    day: 'Which day?',
    hour: 'What time, am or pm?',
    amount: 'What amount?',
    count: 'How many?',
  },
  ur: {
    lead: 'آگے بڑھنے سے پہلے بتائیں:',
    quote: (goal: string) => '«' + goal + '»: ',
    from: endQuestions.from[2]!,
    to: endQuestions.to[2]!,
    pickup: placeQuestions.from[2]!,
    dropoff: placeQuestions.to[2]!,
    city: 'کون سا شہر؟',
    place: 'کون سا علاقہ؟',
    day: 'کون سا دن؟',
    hour: 'کتنے بجے، صبح یا شام؟',
    amount: 'کتنی رقم؟',
    count: 'کتنی تعداد؟',
  },
  hi: {
    lead: 'आगे बढ़ने से पहले बताएँ:',
    quote: (goal: string) => '«' + goal + '»: ',
    from: endQuestions.from[3]!,
    to: endQuestions.to[3]!,
    pickup: placeQuestions.from[3]!,
    dropoff: placeQuestions.to[3]!,
    city: 'कौन सा शहर?',
    place: 'कौन सा इलाका?',
    day: 'कौन सा दिन?',
    hour: 'कितने बजे, सुबह या शाम?',
    amount: 'कितनी रकम?',
    count: 'कितने?',
  },
  bn: {
    lead: 'এগোনোর আগে জানান:',
    quote: (goal: string) => '«' + goal + '»: ',
    from: endQuestions.from[4]!,
    to: endQuestions.to[4]!,
    pickup: placeQuestions.from[4]!,
    dropoff: placeQuestions.to[4]!,
    city: 'কোন শহর?',
    place: 'কোন এলাকা?',
    day: 'কোন দিন?',
    hour: 'কয়টায়, সকাল না সন্ধ্যা?',
    amount: 'কত টাকা?',
    count: 'কয়টি?',
  },
}

/** Asks only for what is missing, one line per request. */
export function askMissing(language: string, gaps: readonly Gap[]) {
  const [base = '', script] = language.toLowerCase().split('-')
  const words = copy[script === 'latn' || !(base in copy) ? 'en' : (base as keyof typeof copy)]
  return [
    words.lead,
    ...gaps.map(
      (gap) => (gap.goal ? words.quote(gap.goal) : '') + gap.kinds.map((k) => words[k]).join(' '),
    ),
  ].join('\n')
}
