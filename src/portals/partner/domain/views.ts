/** What one employee is shown. The preview and the server build their answers the same way. */
import type {
  Employee,
  ListQuery,
  ListResult,
  PartnerRequest,
  Workspace,
} from '../../../../shared/contracts/partner'
import { countBuckets, matchesBucket, matchesSearch, sortRequests } from './buckets'
import { allows } from './permissions'

/** An employee limited to branches sees those and requests not yet given to a branch. */
export const seesBranch = (me: Employee, view: PartnerRequest) =>
  !me.branchIds.length || !view.branchId || me.branchIds.includes(view.branchId)

/** Hides colleagues' phone numbers and price floors from roles that do not manage them. */
export function redact(workspace: Workspace, me: Employee): Workspace {
  const copy = { ...workspace }
  if (!allows(me.role, 'team.manage'))
    copy.employees = copy.employees.map((e) =>
      e.id === me.id || !e.phone ? e : { ...e, phone: '•••••' + e.phone.slice(-3) },
    )
  if (!allows(me.role, 'catalog.write'))
    copy.services = copy.services.map((s) => ({ ...s, minPrice: 0 }))
  return copy
}

export function listOf(all: PartnerRequest[], query: ListQuery, now: number): ListResult {
  const scoped = all.filter(
    (r) =>
      matchesSearch(r, query.search) &&
      (!query.city || r.area.city === query.city) &&
      (!query.branchId || r.branchId === query.branchId),
  )
  const matched = sortRequests(
    scoped.filter((r) => matchesBucket(r, query.bucket, now)),
    query.sort,
  )
  return {
    items: matched.slice(query.offset, query.offset + query.limit),
    total: matched.length,
    counts: countBuckets(scoped, now),
    cities: [...new Set(all.map((r) => r.area.city).filter(Boolean))].sort(),
  }
}
