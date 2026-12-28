import { matchesLanguage, type Page, type Query } from '../../../../../shared/contracts/admin/index.js'

const TIME_KEYS = ['createdAt', 'at', 'startedAt'] as const
const timeOf = (row: object, field?: string) => {
  if (field) return (row as Record<string, number | undefined>)[field] ?? Number.NaN
  for (const key of TIME_KEYS) if (key in row) return (row as Record<string, number>)[key]
  return undefined
}

/** Pure filter, sort and paginate. `searchable` lists the fields free text may match. */
export function runQuery<T extends object>(rows: readonly T[], query: Query, searchable: readonly string[]): Page<T> {
  const needle = query.q?.trim().toLowerCase()
  const filters = Object.entries(query.filters ?? {}).filter(([, v]) => v !== '')
  const wanted = filters.map(([k, v]) => [k, new Set(v.split(','))] as const)
  const out = rows.filter((row) => {
    const r = row as Record<string, unknown>
    for (const [key, values] of wanted) {
      const value = r[key]
      if (key === 'language') {
        if (![...values].some((wanted) => matchesLanguage(value, wanted))) return false
      } else if (!(Array.isArray(value) ? value.some((x) => values.has(String(x))) : values.has(String(value ?? '')))) return false
    }
    const ranged = query.from !== undefined || query.to !== undefined
    const at = ranged ? timeOf(row, query.timeField) : undefined
    if (at !== undefined && (Number.isNaN(at) || (query.from !== undefined && at < query.from) || (query.to !== undefined && at >= query.to))) return false
    return !needle || searchable.some((k) => String(r[k] ?? '').toLowerCase().includes(needle))
  })
  if (query.sort) {
    const sign = query.dir === 'asc' ? 1 : -1
    out.sort((a, b) => {
      const x = (a as Record<string, unknown>)[query.sort!] as number | string | undefined
      const y = (b as Record<string, unknown>)[query.sort!] as number | string | undefined
      if (x === y) return 0
      if (x === undefined) return 1
      if (y === undefined) return -1
      return x < y ? -sign : sign
    })
  }
  const pageSize = Math.min(Math.max(query.pageSize ?? 25, 1), 200)
  const page = Math.min(Math.max(query.page ?? 1, 1), Math.max(Math.ceil(out.length / pageSize), 1))
  return { rows: out.slice((page - 1) * pageSize, page * pageSize), total: out.length, page, pageSize }
}

const PRIORITY_RANK = { critical: 0, high: 1, normal: 2, low: 3 } as const

/** Intervention queue order: priority first, then the oldest problem. */
export function urgentOrder<T extends { priority?: keyof typeof PRIORITY_RANK; attentionSince?: number }>(rows: readonly T[]): T[] {
  const rank = (r: T) => (r.priority ? PRIORITY_RANK[r.priority] : 4)
  return [...rows].sort((a, b) => rank(a) - rank(b) || (a.attentionSince ?? Infinity) - (b.attentionSince ?? Infinity))
}

/** How many records are in each status, over everything given. */
export function statusCounts(rows: readonly object[]) {
  const counts: Record<string, number> = {}
  for (const row of rows as readonly { status: string }[]) counts[row.status] = (counts[row.status] ?? 0) + 1
  return counts
}
