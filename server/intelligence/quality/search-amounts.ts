import { staleValues, withoutStale } from './stale-search.js'
import { amounts, known } from './values.js'
import { tokenize } from './words.js'

// A separate request can start without a change of city. A refinement or a return to the
// first request does not reset the scope. Recognise only explicit new requests here.
const another =
  /^(?:و(?:ابي|ابغي|ابغا|احتاج|اريد|عايز|بدي)|و?(?:طلب ثاني|شي ثاني|موضوع ثاني|ابي بعد|ابغي بعد|كمان ابي|بالمناسبه ابي)|also (?:find|i need)|i also need)(?: |$)/
const reuse = /(?:^| )(?:ب?نفس (?:ال)?(?:ميزانيه|سعر|مبلغ)|same budget)(?: |$)/
const returning = /(?:^| )(?:نرجع|ارجع|رجعنا|back to)(?: |$)/

/**
 * Check scaled amounts as a unit before filtering individual stale words. The words "18"
 * and "thousand" must belong to a single value in a single customer turn.
 */
export function currentSearch(query: string, turns: readonly string[]) {
  const words = query.split(/\s+/).filter(Boolean)
  const owner: number[] = []
  const tokens = words.flatMap((word, i) => {
    const parts = tokenize(word)
    parts.forEach(() => owner.push(i))
    return parts
  })
  const scaled = amounts(tokens).filter(({ start, end }) =>
    tokens.slice(start, end + 1).some((token) => {
      const kind = known(token)?.kind
      return kind === 'scale' || kind === 'couple' || kind === 'hundred'
    }),
  )
  if (!scaled.length) return withoutStale(query, turns)

  const heard = new Set<number>()
  const current = new Set<number>()
  const factors = new Map<number, number>()
  const separate = new Set<number>()
  for (const turn of turns) {
    const said = tokenize(turn)
    const text = said.join(' ')
    if (another.test(text) && !reuse.test(text)) current.clear()
    if (returning.test(text)) for (const value of heard) current.add(value)
    for (const { value, start, end } of amounts(said)) {
      if (start === end) separate.add(value)
      else if (/^\d+$/.test(said[start]!) && known(said[end]!)?.kind === 'scale')
        factors.set(value, Number(said[start]))
      heard.add(value)
      current.add(value)
    }
  }
  const stale = staleValues(turns)
  // A fragment of an obsolete amount is not a new budget, unless also said on its own.
  for (const [value, factor] of factors) {
    if (stale.numbers.has(value) && !separate.has(factor)) stale.numbers.add(factor)
  }
  // Give the existing word filter only the text between whole amounts. A previous budget of
  // «ألف» must not remove the multiplier from its replacement «١٨ ألف».
  const kept: string[] = []
  let from = 0
  const ordinary = (to: number) => {
    if (from < to) kept.push(withoutStale(words.slice(from, to).join(' '), turns, stale))
  }
  for (const { value, start, end } of scaled) {
    // Never synthesize a new budget from pieces of unrelated numbers.
    if (!heard.has(value)) return ''
    const first = owner[start]!
    const after = owner[end]! + 1
    // A span inside a model code or a hyphenated range cannot safely be split.
    const prefix = owner[start - 1] === first
    if (prefix && (owner[start - 2] === first || !/^(?:ب|و|وب|ل)$/.test(tokens[start - 1]!)))
      return ''
    if (owner[end + 1] === after - 1) return ''
    ordinary(first)
    if (current.has(value) && !stale.numbers.has(value)) kept.push(...words.slice(first, after))
    from = after
  }
  ordinary(words.length)
  return kept.filter(Boolean).join(' ')
}
