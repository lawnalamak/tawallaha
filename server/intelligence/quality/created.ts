/**
 * A new request is held to the same rule as a change: a city, day, hour or amount is saved only when
 * the customer wrote it for that request. What fails is left out and asked for; the rest is kept.
 * The same words decide what a quote request may say.
 */
import { cities, cityOf, isPlace, nameOf, occurrences, plainValue, same } from './details.js'
import { isMoment, moments, todayIn, type Moment } from './moments.js'
import { fold } from './target.js'
import { amounts, phone, segmentsOf, standing, type Request, type Said } from './values.js'
import { list, tokenize } from './words.js'
import type { Missing } from '../contracts/index.js'

export type Gap = { goal?: string; kinds: Missing[] }

type Span = { start: number; end: number }
type Mention = Span &
  (
    | { kind: 'city'; city: number }
    | { kind: 'day' | 'hour'; moment: Moment }
    | { kind: 'amount'; value: number }
  )
type Read = { tokens: string[]; mentions: Mention[] }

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
  return { tokens, mentions: found.sort((a, b) => a.start - b.start) }
}

// «من جدة», "from 20 to 30": where it starts, not what is being replaced
const source = /^(?:و)?(?:من|from)$/
const stated = ({ tokens, mentions }: Read) =>
  mentions.filter((m) => {
    const was = standing(tokens, m)
    const back = tokens.slice(Math.max(0, m.start - 3), m.start)
    return !was || (was === 'old' && back.some((t) => source.test(t)))
  })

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
  const kinds: Missing[] = wrong(value, allowed, context, money).map((m) => m.kind)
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

/** The goal without the cities, days and amounts that were not written. */
function cleaned(goal: string, allowed: Allowed, context: Context) {
  const words = goal.split(/\s+/).filter(Boolean)
  const owner: number[] = []
  words.forEach((word, i) => tokenize(word).forEach(() => owner.push(i)))
  const drop = new Set(
    wrong(goal, allowed, context, false).flatMap((m) => owner.slice(m.start, m.end + 1)),
  )
  if (!drop.size) return goal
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
    urgent: !otherDay && tokenize(message).some((t) => rightNow.has(t)),
    said: [message, ...userTexts(history)],
  }
}

const savedValues = (open: readonly Request[]) =>
  open.flatMap((r) => Object.values(r.constraints).map(String))

type Created = { goal: string; constraints: Record<string, string> }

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
  const current = read(message, today)
  const others = creates.map((op, i) => {
    const words = tokenize(op.goal)
    const places = new Set(cities(words).flatMap((c) => words.slice(c.start, c.end + 1)))
    const plain = op.goal
      .split(/\s+/)
      .filter((w) => !tokenize(w).some((t) => places.has(t)))
      .join(' ')
    return { id: `new:${i}`, goal: plain, constraints: {} }
  })
  const owners = segmentsOf(current.tokens, [...open, ...others], current.mentions)
  const good = stated(current)
  const openOnly = (m: Mention) => {
    const by = owners(m.start)
    return by.length > 0 && by.every((id) => open.some((r) => r.id === id))
  }
  const answering = read(asked(history), today)
  const cityBefore = [...userTexts(history), ...savedValues(open)].flatMap((t) =>
    stated(read(t, today)).filter((m) => m.kind === 'city'),
  )

  const results = creates.map((op, i) => {
    const allowed: Allowed = (kind) => {
      const written = good.filter((m) => m.kind === kind)
      const own = written.filter((m) => owners(m.start).includes(`new:${i}`))
      if (own.length) return own
      const rest = written.filter((m) => !openOnly(m))
      // With one new request, whatever is not an open request's is its own, such as a range
      if (written.length) return creates.length === 1 ? rest : single(rest)
      const earlier = single(stated(answering).filter((m) => m.kind === kind))
      return earlier.length || kind !== 'city' ? earlier : single(cityBefore)
    }
    const kinds: Missing[] = []
    const constraints: Record<string, string> = {}
    for (const [name, raw] of Object.entries(op.constraints)) {
      const checked = field(name, String(raw), allowed, context)
      if (!checked.kinds.length) constraints[name] = raw
      else if (checked.keep) constraints[name] = checked.keep
      kinds.push(...checked.kinds)
    }
    const goal = cleaned(op.goal, allowed, context)
    kinds.push(...wrong(op.goal, allowed, context, false).map((m) => m.kind))
    return { goal, constraints, kinds: [...new Set(kinds)] }
  })
  return { others, results }
}

/** What a text built for a provider says that the customer never wrote. */
export function unwritten(
  message: string,
  history: readonly Said[],
  open: readonly Request[],
  texts: readonly string[],
  now: string,
): Missing[] {
  const context = contextOf(message, history, now)
  const { today } = context
  const current = stated(read(message, today))
  const earlier = [...userTexts(history), ...savedValues(open)].flatMap((t) =>
    stated(read(t, today)),
  )
  const allowed: Allowed = (kind) => {
    const written = current.filter((m) => m.kind === kind)
    return written.length ? written : earlier.filter((m) => m.kind === kind)
  }
  return [...new Set(texts.flatMap((t) => wrong(t, allowed, context, false).map((m) => m.kind)))]
}

const copy = {
  ar: {
    lead: 'قبل ما أكمل أبي أتأكد:',
    quote: (goal: string) => '«' + goal + '»: ',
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
