/** What one employee may do with one task, and which task comes first. */
import type { Role } from '../../../../shared/contracts/partner'
import type {
  Capability,
  DispatchAction,
  WorkItem,
} from '../../../../shared/contracts/partner/dispatch'
import { allows } from './permissions'

export type TaskAction = Exclude<DispatchAction['type'], 'availability'>

/** Once work has started the task stays with whoever is doing it. */
const SETTLED: WorkItem['progress'][] = ['working', 'reported', 'closed']

export const manages = (role: Role) => role === 'owner' || role === 'manager'

export function taskActions(
  item: WorkItem,
  me: { id: string; role: Role },
  capabilities: readonly Capability[],
): TaskAction[] {
  if (SETTLED.includes(item.progress)) return []
  const mine = item.employeeId === me.id
  const travelling = mine && allows(me.role, 'execution.write') && item.state === 'scheduled'
  const rules: [TaskAction, Capability, boolean][] = [
    ['claim', 'claim', !item.employeeId && allows(me.role, 'offers.write')],
    ['assign', 'assign', manages(me.role)],
    ['release', 'claim', Boolean(item.employeeId) && (mine || manages(me.role))],
    ['en_route', 'travel', travelling && item.progress === 'assigned'],
    ['arrived', 'travel', travelling && item.progress === 'en_route'],
  ]
  return rules
    .filter(([, capability, allowed]) => allowed && capabilities.includes(capability))
    .map(([action]) => action)
}

const RANK: Record<WorkItem['progress'], number> = {
  working: 0,
  arrived: 1,
  en_route: 2,
  assigned: 3,
  unassigned: 4,
  reported: 5,
  closed: 6,
}

export const byUrgency = (items: readonly WorkItem[]) =>
  [...items].sort(
    (a, b) => RANK[a.progress] - RANK[b.progress] || a.updatedAt.localeCompare(b.updatedAt),
  )
