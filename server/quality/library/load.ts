// Reads the scenario library. One text file per sector; the format is in README.md beside the files.
// The loader rejects a library that is short, malformed or repeats itself. Nothing here reaches the
// system under test except the message texts.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Turn = {
  say: string
  /** 0 is the case's customer, 1 a second sender on another number. */
  from: 0 | 1
  /** Required and forbidden behaviour, judged by a reader or a real model. Never sent anywhere. */
  must: string[]
  never: string[]
  /** A search of the customer's own words is expected to run. */
  search: boolean
  /** No reply and no model call are expected (a shop's automatic message). */
  quiet: boolean
  /** The server may answer by itself (a built-in command). */
  own: boolean
  /** Earlier facts that must be in front of the model at this turn. */
  keep: string[]
  /** Superseded or foreign values that must not be searched. */
  drop: string[]
  /** Numbers the reply must state when the model asks the server to compare two offers. */
  compare: string[]
}
export type Case = {
  id: string
  sector: string
  sectorName: string
  category: string
  categoryName: string
  title: string
  intent: string
  known: string
  missing: string
  constraints: string
  dialect: string
  /** Held cases are reported as counts only. */
  split: 'dev' | 'held'
  prior: string[]
  turns: Turn[]
}

export const dialects: Record<string, string> = {
  sa: 'سعودية',
  eg: 'مصرية',
  sy: 'سورية',
  jo: 'أردنية',
  sd: 'سودانية',
  gu: 'خليجية غير سعودية',
  en: 'إنجليزية',
  ur: 'أردية',
  hi: 'هندية',
  bn: 'بنغالية',
}

const list = (s: string) =>
  s
    .split('،')
    .flatMap((p) => p.split(','))
    .map((p) => p.trim())
    .filter(Boolean)

/** The `@` tags of a message. */
function tag(turn: Turn, rest: string, at: string) {
  for (const part of rest.split(/\s+(?=[a-z]+(?::|\s|$))/)) {
    const [name, value = ''] = part.split(/:(.*)/s)
    if (name === 's') turn.search = true
    else if (name === 'q') turn.quiet = true
    else if (name === 'own') turn.own = true
    else if (name === 'k') turn.keep = list(value)
    else if (name === 'x') turn.drop = list(value)
    else if (name === 'cmp') turn.compare = list(value)
    else throw new Error(at + ' unknown tag ' + part)
  }
}

export function parse(text: string, file: string): Case[] {
  const cases: Case[] = []
  let sector = ''
  let sectorName = ''
  let category = ''
  let categoryName = ''
  let n = 0
  let current: Case | undefined
  let turn: Turn | undefined
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const at = `${file}:${i + 1}`
    const mark = line.split(' ')[0]
    const rest = line.slice(mark.length).trim()
    if (mark === '#') {
      ;[sector, sectorName] = [rest.split(' ')[0], rest.slice(rest.indexOf(' ') + 1)]
    } else if (mark === '##') {
      ;[category, categoryName] = [rest.split(' ')[0], rest.slice(rest.indexOf(' ') + 1)]
      n = 0
    } else if (mark === '=') {
      n++
      current = {
        id: `${sector}-${category}-${String(n).padStart(2, '0')}`,
        sector,
        sectorName,
        category,
        categoryName,
        title: rest,
        intent: '',
        known: '',
        missing: '',
        constraints: '',
        dialect: 'sa',
        split: n === 5 || n === 10 ? 'held' : 'dev',
        prior: [],
        turns: [],
      }
      turn = undefined
      cases.push(current)
    } else if (!current) throw new Error(at + ' text before the first case')
    else if (mark === 'م') {
      const [intent, known, missing, constraints] = rest.split('|').map((p) => p.trim())
      Object.assign(current, { intent, known, missing, constraints })
    } else if (mark === 'ل') {
      if (!dialects[rest]) throw new Error(at + ' unknown dialect ' + rest)
      current.dialect = rest
    } else if (mark === '<') current.prior.push(rest)
    else if (mark === '>' || mark === '>>') {
      turn = {
        say: rest,
        from: mark === '>' ? 0 : 1,
        must: [],
        never: [],
        search: false,
        quiet: false,
        own: false,
        keep: [],
        drop: [],
        compare: [],
      }
      current.turns.push(turn)
    } else if (!turn) throw new Error(at + ' a rule before any message')
    else if (mark === '+') turn.must.push(rest)
    else if (mark === '-') turn.never.push(rest)
    else if (mark === '@') tag(turn, rest, at)
    else throw new Error(at + ' unknown line: ' + line)
  })
  return cases
}

export const western = (s: string) => s.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf))
/** For comparing wording: no marks, one alef and ya, western digits, words only. */
export const plainWords = (s: string) =>
  western(s)
    .normalize('NFKD')
    .replace(/\p{M}|ـ/gu, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

const overlap = (a: Set<string>, b: Set<string>) => {
  let both = 0
  for (const w of a) if (b.has(w)) both++
  return both / (a.size + b.size - both)
}

/** Everything wrong with the library. `full` also demands 20 sectors × 5 categories × 10 cases. */
export function problems(cases: Case[], full = false) {
  const found: string[] = []
  const seen = new Map<string, string>()
  const once = (key: string, id: string, what: string) => {
    if (seen.has(key)) found.push(`${id} ${what} ${seen.get(key)}`)
    else seen.set(key, id)
  }
  const groups = new Map<string, number>()
  for (const c of cases) {
    once('id ' + c.id, c.id, 'repeats the id of')
    once('title ' + plainWords(c.title).join(' '), c.id, 'has the title of')
    once(
      'said ' + c.turns.map((t) => plainWords(t.say).join(' ')).join(' / '),
      c.id,
      'says the same messages as',
    )
    groups.set(`${c.sector}-${c.category}`, (groups.get(`${c.sector}-${c.category}`) ?? 0) + 1)
    if (!c.intent || !c.known || !c.missing || !c.constraints) found.push(c.id + ' lacks a meta field')
    if (!c.turns.length) found.push(c.id + ' has no message')
    const said = [...c.prior]
    for (const t of c.turns) {
      if (!t.must.length || !t.never.length) found.push(c.id + ' a turn lacks a rule')
      said.push(t.say)
      const all = western(said.join(' \n '))
      for (const k of [...t.keep, ...t.drop])
        if (!all.includes(western(k))) found.push(`${c.id} tag value «${k}» was never said`)
    }
  }
  for (const [g, n] of groups) if (n !== 10) found.push(`${g} holds ${n} cases, not 10`)
  for (const sector of new Set(cases.map((c) => c.sector))) {
    const n = [...groups.keys()].filter((g) => g.startsWith(sector + '-')).length
    if (n !== 5) found.push(`${sector} has ${n} categories, not 5`)
  }
  if (full) {
    const sectors = new Set(cases.map((c) => c.sector))
    if (sectors.size !== 20) found.push(`${sectors.size} sectors, not 20`)
    if (groups.size !== 100) found.push(`${groups.size} categories, not 100`)
    if (cases.length !== 1000) found.push(`${cases.length} cases, not 1000`)
  }
  return found
}

/**
 * Cases whose whole wording is nearly another's. A heuristic for a reader to check: it cannot show
 * that two differently worded cases test different things.
 */
export function lookalikes(cases: Case[], threshold = 0.75) {
  const words = cases.map((c) => new Set(plainWords(c.turns.map((t) => t.say).join(' '))))
  const pairs: [string, string, number][] = []
  for (let i = 0; i < cases.length; i++)
    for (let j = i + 1; j < cases.length; j++) {
      const s = overlap(words[i], words[j])
      if (s >= threshold) pairs.push([cases[i].id, cases[j].id, Math.round(s * 100) / 100])
    }
  return pairs
}

export const dir = process.env.LIBRARY_DIR ?? 'server/quality/library/sectors'
export const load = () =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .flatMap((f) => parse(readFileSync(join(dir, f), 'utf8'), f))

export const variantDir = process.env.VARIANTS_DIR ?? 'server/quality/library/variants'

/**
 * The same scenarios said in another dialect or language: one block per case, one line per dialect,
 * messages split by ¦. The rules and meta are the case's, and so are a message's tags unless the line
 * gives its own after @. A variant is not a new scenario.
 */
export function vary(base: Case[], text: string, file: string): Case[] {
  const byId = new Map(base.map((c) => [c.id, c]))
  const found: Case[] = []
  let current: Case | undefined
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const at = `${file}:${i + 1}`
    if (line.startsWith('= ')) {
      current = byId.get(line.slice(2).trim())
      if (!current) throw new Error(at + ' no such case')
      return
    }
    const c = current
    if (!c) throw new Error(at + ' a variant before any case')
    const dialect = line.split(' ')[0]
    if (!dialects[dialect]) throw new Error(at + ' unknown dialect ' + dialect)
    if (dialect === c.dialect) throw new Error(at + ' the case is already in ' + dialect)
    const said = line
      .slice(dialect.length + 1)
      .split('¦')
      .map((s) => s.trim())
    if (c.prior.length) throw new Error(at + ' earlier messages cannot be varied yet')
    if (said.length !== c.turns.length)
      throw new Error(`${at} ${said.length} messages, the case has ${c.turns.length}`)
    found.push({
      ...c,
      id: `${c.id}~${dialect}`,
      dialect,
      turns: said.map((segment, n) => {
        const [say, own] = segment.split(' @ ')
        const turn: Turn = { ...c.turns[n], say }
        if (own !== undefined) {
          Object.assign(turn, { search: false, quiet: false, own: false })
          Object.assign(turn, { keep: [], drop: [], compare: [] })
          tag(turn, own, at)
        }
        return turn
      }),
    })
  })
  return found
}

/** Everything wrong with the variants: each varied case needs every other dialect, in its own words. */
export function variantProblems(base: Case[], found: Case[]) {
  const wrong: string[] = []
  const wording = (c: Case) => c.turns.map((t) => plainWords(t.say).join(' ')).join(' / ')
  const said = new Map(base.map((c) => [wording(c), c.id]))
  const ids = new Set<string>()
  for (const v of found) {
    if (ids.has(v.id)) wrong.push(v.id + ' is written twice')
    ids.add(v.id)
    const words = wording(v)
    if (said.has(words)) wrong.push(`${v.id} says the same messages as ${said.get(words)}`)
    else said.set(words, v.id)
    const heard: string[] = []
    for (const t of v.turns) {
      heard.push(t.say)
      const all = western(heard.join(' \n '))
      for (const value of [...t.keep, ...t.drop])
        if (!all.includes(western(value))) wrong.push(`${v.id} tag value «${value}» was never said`)
    }
  }
  const varied = new Set(found.map((v) => v.id.split('~')[0]))
  for (const c of base.filter((c) => varied.has(c.id)))
    for (const dialect of Object.keys(dialects))
      if (dialect !== c.dialect && !ids.has(`${c.id}~${dialect}`))
        wrong.push(`${c.id} lacks the ${dialect} variant`)
  return wrong
}

export const loadVariants = (base = load()) =>
  readdirSync(variantDir)
    .filter((f) => f.endsWith('.txt'))
    .sort()
    .flatMap((f) => vary(base, readFileSync(join(variantDir, f), 'utf8'), f))
