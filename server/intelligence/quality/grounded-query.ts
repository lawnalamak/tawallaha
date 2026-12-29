/**
 * Keeps only the search words the customer wrote, so a word the model adds is never sent. Refuses
 * the query when more than a third of it was added: what is left may no longer be the request.
 * `prefixes` are letters Arabic attaches to a word ("بالجبيل" grounds "الجبيل").
 */
export function groundedQuery(query: string, said: Set<string>, prefixes: string[]) {
  const words = query.split(/\s+/).filter(Boolean)
  const kept = words.filter((w) => said.has(w) || prefixes.some((p) => said.has(p + w)))
  if (!words.length) return
  if (kept.length === words.length) return words.join(' ')
  if (kept.length >= 2 && kept.length * 3 >= words.length * 2) return kept.join(' ')
}
