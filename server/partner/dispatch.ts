import type { Employee, PartnerRequest } from '../../shared/contracts/partner'
import {
  dispatchAction,
  dispatchSnapshot,
  type Capability,
  type DispatchAction,
  type WorkItem,
} from '../../shared/contracts/partner/dispatch'
import { expire } from '../../src/portals/partner/domain/expiry'
import { manages, taskActions } from '../../src/portals/partner/domain/tasks'
import { seesBranch } from '../../src/portals/partner/domain/views'
import { ApiError } from './errors'
import { RECEIPT_MS } from './expiry'
import { sha256 } from './secrets'
import type { BusinessRecord, Tx } from './store'

/** The assignment lives and expires with its own invitation. Never copy a customer's details. */
export type Assignment = Pick<WorkItem, 'revision' | 'employeeId' | 'progress' | 'updatedAt'> & {
  /** Only the immediate transition from unassigned has a prior claimable branch. Never sent. */
  claimableBranch?: WorkItem['branchId']
}
export type DispatchRow = { view: PartnerRequest; assignment?: Assignment }
export type DispatchStore = {
  rows(businessId: string, now: number): Promise<DispatchRow[]>
  save(businessId: string, item: WorkItem, claimableBranch?: WorkItem['branchId']): Promise<void>
  offDuty(businessId: string): Promise<string[]>
  setOffDuty(businessId: string, ids: string[]): Promise<void>
}

type Staff = { business: BusinessRecord; me: Employee }
type Write = { key: string; body: unknown }

const denied = () => new ApiError(403, 'forbidden')
const conflict = (reason: string) => new ApiError(409, reason)

function capable({ me }: Staff, invites: boolean) {
  const capabilities: Capability[] = []
  if (me.role !== 'viewer') capabilities.push('availability', 'claim', 'travel')
  if (manages(me.role)) capabilities.push('assign')
  if (invites && me.role === 'owner') capabilities.push('team')
  return capabilities
}

function progress(state: PartnerRequest['state'], held?: Assignment): WorkItem['progress'] {
  if (['completed', 'cancelled', 'declined', 'expired', 'closed'].includes(state)) return 'closed'
  if (state === 'in_progress') return 'working'
  if (state === 'awaiting_customer' || state === 'disputed') return 'reported'
  return held?.employeeId ? held.progress : 'unassigned'
}

/** The same scope applies to dispatch, the request list, details and offers. */
export function visibleTask(
  { business, me }: Staff,
  { view, assignment }: DispatchRow,
): WorkItem | null {
  if (!seesBranch(me, view)) return null
  const holder =
    assignment?.employeeId &&
    business.employees.find(
      (e) =>
        e.id === assignment.employeeId &&
        e.state === 'active' &&
        e.role !== 'viewer' &&
        seesBranch(e, view),
    )
  const employeeId = holder ? holder.id : null
  if (me.role === 'technician' && employeeId !== me.id) return null
  if (me.role === 'agent' && employeeId && employeeId !== me.id) return null
  // Removing or disabling an employee frees the work and invalidates earlier screens.
  const released = !!assignment?.employeeId && !holder
  return {
    requestId: view.id,
    state: view.state,
    branchId: view.branchId,
    employeeId,
    revision: (assignment?.revision ?? 0) + Number(released),
    progress: progress(view.state, released ? undefined : assignment),
    updatedAt: assignment?.updatedAt ?? view.updatedAt,
  }
}

// The winner's task stays private. Only an agent allowed to claim the previous free revision in
// this business and still within the current branch may learn that the screen went stale.
function lostClaim(
  who: Staff,
  row: DispatchRow | undefined,
  expectedRevision: number,
  capabilities: Capability[],
) {
  if (who.me.role !== 'agent' || !row || !seesBranch(who.me, row.view)) return false
  const { assignment, view } = row
  if (
    assignment?.claimableBranch === undefined ||
    assignment.revision !== expectedRevision + 1 ||
    !assignment.employeeId
  )
    return false
  const prior = visibleTask(who, { view: { ...view, branchId: assignment.claimableBranch } })
  return !!prior && taskActions(prior, who.me, capabilities).includes('claim')
}

function colleague(me: Employee, other: Employee) {
  if (other.state !== 'active') return false
  if (me.role === 'technician') return me.id === other.id
  return (
    !me.branchIds.length ||
    !other.branchIds.length ||
    other.branchIds.some((b) => me.branchIds.includes(b))
  )
}

function change(
  { business, me }: Staff,
  item: WorkItem,
  action: Exclude<DispatchAction, { type: 'availability' }>,
  capabilities: Capability[],
  at: string,
) {
  if (action.type === 'assign' && !manages(me.role)) throw denied()
  if (action.type === 'release' && !manages(me.role) && item.employeeId !== me.id) throw denied()
  if ((action.type === 'en_route' || action.type === 'arrived') && item.employeeId !== me.id)
    throw denied()
  if (action.type === 'claim' && me.role === 'technician') throw denied()
  if (action.expectedRevision !== item.revision) throw conflict('stale')
  if (!taskActions(item, me, capabilities).includes(action.type)) throw conflict('state')
  switch (action.type) {
    case 'assign': {
      const person = business.employees.find((e) => e.id === action.employeeId && colleague(me, e))
      if (!person || person.role === 'viewer') throw new ApiError(422, 'employeeId')
      const branch = action.branchId
      // A branch manager cannot remove the scope from a restricted request.
      if (
        branch === null
          ? me.branchIds.length && item.branchId
          : !business.branches.some((b) => b.id === branch && b.active) ||
            (me.branchIds.length && !me.branchIds.includes(branch)) ||
            (person.branchIds.length && !person.branchIds.includes(branch))
      )
        throw new ApiError(422, 'branchId')
      item.employeeId = person.id
      item.branchId = branch
      item.progress = 'assigned'
      break
    }
    case 'claim':
      item.employeeId = me.id
      item.progress = 'assigned'
      break
    case 'release':
      item.employeeId = null
      item.progress = 'unassigned'
      break
    case 'en_route':
    case 'arrived':
      item.progress = action.type
      break
  }
  item.revision++
  item.updatedAt = at
}

/** Called inside the transaction that authenticated the cookie and checked the screen identity. */
export async function dispatch(tx: Tx, who: Staff, now: number, invites: boolean, write?: Write) {
  const storage = tx.dispatch
  if (!storage) throw new ApiError(404, 'no_route')
  const { business, me } = who
  const businessId = business.business.id
  if (business.dataDeletionRequestedAt || me.state !== 'active') throw denied()
  const capabilities = capable(who, invites)
  const serverTime = new Date(now).toISOString()
  const offDuty = new Set(await storage.offDuty(businessId))
  const items: WorkItem[] = []
  const rows = await storage.rows(businessId, now)
  for (const row of rows) {
    expire(row.view, now)
    const item = visibleTask(who, row)
    if (item) items.push(item)
  }
  if (write) {
    if (me.role === 'viewer') throw denied()
    if (!write.key || write.key.length > 200) throw new ApiError(400, 'key_required')
    const parsed = dispatchAction.safeParse(write.body)
    if (!parsed.success) throw new ApiError(422, 'invalid')
    const action = parsed.data
    const receipt = 'dispatch:' + (await sha256(JSON.stringify([businessId, me.id, write.key])))
    const print = await sha256(JSON.stringify(action))
    const known = await tx.receipt(receipt)
    if (known && Date.parse(known.expiresAt) > now) {
      if (known.print !== print) throw conflict('key_reused')
    } else {
      if (action.type === 'availability') {
        if (action.available) offDuty.delete(me.id)
        else offDuty.add(me.id)
        const active = business.employees.filter((e) => e.state === 'active' && offDuty.has(e.id))
        await storage.setOffDuty(
          businessId,
          active.map((e) => e.id),
        )
      } else {
        const item = items.find((i) => i.requestId === action.requestId)
        if (!item) {
          if (action.type === 'claim') {
            const row = rows.find((r) => r.view.id === action.requestId)
            if (lostClaim(who, row, action.expectedRevision, capabilities)) throw conflict('claim_lost')
          }
          throw new ApiError(404, 'not_found')
        }
        const held = await tx.hold(businessId + ':' + item.requestId)
        if (held && Date.parse(held.expiresAt) > now) throw conflict('in_progress')
        const claimableBranch = item.employeeId === null ? item.branchId : undefined
        change(who, item, action, capabilities, serverTime)
        await storage.save(businessId, item, claimableBranch)
      }
      await tx.putReceipt(receipt, {
        print,
        done: true,
        expiresAt: new Date(now + RECEIPT_MS).toISOString(),
      })
    }
  }
  return dispatchSnapshot.parse({
    version: 1,
    businessId,
    employeeId: me.id,
    role: me.role,
    capabilities,
    available: !offDuty.has(me.id),
    roster: business.employees
      .filter((e) => colleague(me, e))
      .map(({ id, name, role, branchIds }) => ({
        id,
        // Assignments still need the owner's seat id, but staff only need its business label.
        name:
          role === 'owner' && me.role !== 'owner'
            ? business.business.name.replace(/\s+/gu, ' ').slice(0, 60)
            : name,
        role,
        branchIds: me.branchIds.length ? branchIds.filter((b) => me.branchIds.includes(b)) : branchIds,
        available: !offDuty.has(id),
      })),
    items: items.filter(
      (i) => i.progress !== 'closed' && (me.role !== 'technician' || i.employeeId === me.id),
    ),
    serverTime,
  })
}
