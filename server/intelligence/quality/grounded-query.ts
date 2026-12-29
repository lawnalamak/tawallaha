import { cities } from './details.js'
import { known as numberWord } from './values.js'
import { tokenize } from './words.js'

/**
 * Keeps only the search words the customer wrote, so a word the model adds is never sent. Refuses
 * the query when more than a third of it was added: what is left may no longer be the request.
 * `prefixes` are letters Arabic attaches to a word ("بالجبيل" grounds "الجبيل").
 */
export function groundedQuery(query: string, said: Set<string>, prefixes: string[]) {
  const words = query.split(/\s+/).filter(Boolean)
  const known = (w: string) => said.has(w) || prefixes.some((p) => said.has(p + w))
  const kept = words.filter(known)
  if (!words.length) return
  if (kept.length === words.length) return words.join(' ')
  if (kept.length < 2 || kept.length * 3 < words.length * 2) return

  // Discarding one invented word can erase a city or turn «تسعين ألف» into «ألف».
  // Match whole city spans, including two-word names, against the original words.
  const added = new Set<number>()
  const tokens: string[] = []
  for (const word of words) {
    const parts = tokenize(word)
    if (!known(word)) {
      if (/\p{N}/u.test(word) || parts.some(numberWord)) return
      parts.forEach((_, i) => added.add(tokens.length + i))
    }
    tokens.push(...parts)
  }
  if (cities(tokens).some(({ start, end }) => added.has(start) || added.has(end))) return
  return kept.join(' ')
}
