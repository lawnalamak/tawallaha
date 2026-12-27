// The console's pages and counters against what the WhatsApp Worker itself stored. Pure: parity.workerd.mjs reads
// both sides and this says where they differ. Only counts and derived ids are compared, never what was said.

/** Statuses the contract cannot tell apart from the stored record (READ_BINDING.md, §4). */
const group = (status) => (status === 'contacting' || status === 'awaiting_partner' ? 'sent' : status)
const APPOINTMENT = {
  review: 'awaiting_approval', waiting: 'sent', confirmed: 'coordinated', working: 'in_progress', reported: 'in_progress',
  complete: 'completed', disputed: 'stuck',
}
const CLOSED = ['completed', 'cancelled']
const add = (counts, key, by = 1) => ((counts[key] = (counts[key] ?? 0) + by), counts)

/** `conversations`: each customer's stored thread, and whether they cleared a request they had. */
export function truth(conversations) {
  const known = { people: 0, offers: 0, cleared: 0, requests: {} }
  for (const { thread, cleared } of conversations) {
    if (!thread || thread.profile) continue
    known.people++
    if (cleared) known.cleared++
    const { collection, proposal } = thread
    const offers = collection?.offers?.filter((o) => !o.withdrawn).length ?? 0
    const status = collection
      ? APPOINTMENT[collection.appointment?.stage] ?? (offers ? 'offers_received' : 'sent')
      : proposal && 'awaiting_approval'
    if (status) {
      add(known.requests, status)
      known.offers += offers
    }
  }
  return known
}

/** Every page of a list from its first, by its cursors, then back again from the last. */
export async function walk(list, query) {
  const pages = []
  for (let cursor; pages.length < 100; ) {
    const page = await list({ ...query, ...(cursor && { cursor }) })
    pages.push(page)
    cursor = page.cursors?.next
    if (!cursor) break
  }
  const back = [...pages.at(-1).rows.map((r) => r.id)]
  for (let cursor = pages.at(-1).cursors?.prev, steps = 0; cursor && steps < 100; steps++) {
    const page = await list({ ...query, cursor })
    back.unshift(...page.rows.map((r) => r.id))
    cursor = page.cursors?.prev
  }
  return { rows: pages.flatMap((p) => p.rows), pages, back, pageSize: query.pageSize }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const sorted = (counts) => Object.fromEntries(Object.entries(counts).filter(([, n]) => n).sort())
const statuses = (rows) => sorted(rows.reduce((counts, r) => add(counts, r.status), {}))

export function compare(known, { requests, ascending, users, byStatus, overview }) {
  const found = []
  const differ = (what, got, expected) => same(got, expected) || found.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(expected)}`)
  const partial = requests.pages.some((p) => p.partial)

  for (const [name, read] of [['requests', requests], ['users', users]]) {
    const ids = read.rows.map((r) => r.id)
    if (new Set(ids).size !== ids.length) found.push(`${name}: a record is listed twice`)
    if (read.pages.some((p) => p.rows.length > read.pageSize)) found.push(`${name}: a page is longer than asked`)
    differ(`${name} read back through the cursors`, read.back, ids)
    const born = read.rows.map((r) => r.createdAt ?? 0)
    if (born.some((time, i) => i && time > born[i - 1])) found.push(`${name}: the pages are out of order`)
    for (const page of read.pages) {
      if (partial && (page.total !== undefined || page.counts)) found.push(`${name}: a partial reading gives a total or counts`)
      if (!partial && page.total !== ids.length) found.push(`${name}: a page says total ${page.total}, and ${ids.length} are listed`)
    }
  }
  differ('requests in ascending order', ascending.rows.map((r) => r.id).sort(), requests.rows.map((r) => r.id).sort())

  // Against what is stored. A cleared request may remain, as cancelled.
  const listed = requests.rows.reduce((counts, r) => add(counts, group(r.status)), {})
  const cancelled = listed.cancelled ?? 0
  delete listed.cancelled
  differ('requests stored, by where they stand', sorted(listed), sorted(known.requests))
  if (cancelled > known.cleared) found.push(`requests cancelled: ${cancelled}, and ${known.cleared} were cleared`)
  differ('people', users.rows.length, known.people)
  const unknown = requests.rows.filter((r) => r.userId && !users.rows.some((u) => u.id === r.userId))
  if (unknown.length) found.push(`requests: ${unknown.length} name a person who is not listed`)

  const counted = statuses(requests.rows)
  for (const [status, read] of Object.entries(byStatus))
    differ(`${status} filtered`, read.rows.map((r) => r.id), requests.rows.filter((r) => r.status === status).map((r) => r.id))
  if (partial) {
    for (const [key, figure] of Object.entries(overview.figures)) if (figure.state === 'ok') found.push(`overview ${key}: given from a partial reading`)
    return [...new Set(found)]
  }

  for (const page of requests.pages) differ('counts beside the list', sorted(page.counts ?? {}), counted)
  for (const [status, read] of Object.entries(byStatus))
    for (const page of read.pages) differ(`${status} filtered total`, page.total, counted[status] ?? 0)

  const value = (key, expected) => {
    const figure = overview.figures[key]
    if (figure?.state !== 'not_provided') differ(`overview ${key}`, figure?.value ?? figure?.state, expected)
  }
  const total = requests.rows.length
  value('requests', total)
  value('open', requests.rows.filter((r) => !CLOSED.includes(r.status)).length)
  value('stuck', (counted.stuck ?? 0) + (counted.needs_human ?? 0))
  value('newUsers', known.people)
  value('activeUsers', new Set(requests.rows.map((r) => r.userId)).size)
  value('offers', known.offers)
  differ('overview statusMix', overview.statusMix.state === 'ok' ? sorted(Object.fromEntries(overview.statusMix.counts.map((c) => [c.status, c.count]))) : overview.statusMix.state, counted)
  differ('overview daily', overview.daily.days?.reduce((sum, day) => sum + day.count, 0) ?? overview.daily.state, total)
  return [...new Set(found)]
}
