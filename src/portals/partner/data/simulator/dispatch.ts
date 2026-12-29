/**
 * Task distribution for the preview and the tests. It enforces what the real server must enforce:
 * who sees which task, who may claim or assign it, and that a stale screen changes nothing.
 */
import { PartnerError, normalizePhone, type Employee } from '../../../../../shared/contracts/partner'
import {
  dispatchAction,
  type Capability,
  type DispatchAction,
  type DispatchSnapshot,
  type WorkItem,
} from '../../../../../shared/contracts/partner/dispatch'
import { allows } from '../../domain/permissions'
import type { DispatchGateway, TeamInvite } from '../dispatch'
import { iso } from './seed'
import type { SimBusiness, SimRequest, SimState, SimTask } from './types'

/** Everything the preview can show. A real server names only what it has built. */
export const SIM_CAPABILITIES: Capability[] = [
  'team', 'branches', 'availability', 'assign', 'claim', 'travel', 'execution',
  'notifications', 'attachments', 'catalog', 'profile', 'reports', 'assistant',
]

export type SimHost = {
  state(): SimState
  context(): { biz: SimBusiness; me: Employee }
  visible(): SimRequest[]
  wait(): Promise<void>
  now(): number
  commit(): void
  signIn(businessId: string, employeeId: string): Promise<unknown>
  subscribe(listener: () => void): () => void
  /** Returns true when this exact write already happened. */
  replay(key: string, payload: unknown): { done: boolean; record: () => void }
}

const CLOSED = ['completed', 'cancelled', 'declined', 'expired', 'closed']
const manages = (me: Employee) => me.role === 'owner' || me.role === 'manager'

/** How far a task is. The request's own state wins over what was recorded on the way. */
function progressOf(state: string, task: SimTask | undefined): WorkItem['progress'] {
  if (CLOSED.includes(state)) return 'closed'
  if (state === 'in_progress') return 'working'
  if (state === 'awaiting_customer' || state === 'disputed') return 'reported'
  return task?.employeeId ? task.progress : 'unassigned'
}

export const holderOf = (state: SimState, requestId: string) =>
  state.tasks?.[requestId]?.employeeId ?? null

function itemOf(state: SimState, { view }: SimRequest): WorkItem {
  const task = state.tasks?.[view.id]
  return {
    requestId: view.id,
    state: view.state,
    revision: task?.revision ?? 0,
    branchId: view.branchId,
    employeeId: task?.employeeId ?? null,
    progress: progressOf(view.state, task),
    updatedAt: task?.updatedAt ?? view.updatedAt,
  }
}

/** A technician follows their own work; an agent follows what is free or theirs. */
function concerns(me: Employee, item: WorkItem) {
  if (item.progress === 'closed') return false
  if (me.role === 'technician') return item.employeeId === me.id
  if (me.role === 'agent') return item.employeeId === null || item.employeeId === me.id
  return true
}

function snapshotOf(host: SimHost): DispatchSnapshot {
  const { biz, me } = host.context()
  const state = host.state()
  const offDuty = state.offDuty ?? []
  const colleagues = biz.employees.filter(
    (e) =>
      e.state === 'active' &&
      (me.role === 'technician'
        ? e.id === me.id
        : !me.branchIds.length || !e.branchIds.length || e.branchIds.some((b) => me.branchIds.includes(b))),
  )
  return {
    version: 1,
    businessId: biz.business.id,
    employeeId: me.id,
    role: me.role,
    capabilities: SIM_CAPABILITIES,
    available: !offDuty.includes(me.id),
    roster: colleagues.map(({ id, name, role, branchIds }) => ({
      id,
      name,
      role,
      branchIds,
      available: !offDuty.includes(id),
    })),
    items: host
      .visible()
      .map((r) => itemOf(state, r))
      .filter((item) => concerns(me, item)),
    serverTime: iso(host.now()),
  }
}

/** Changes one task, or refuses. Nothing is written before every rule has passed. */
function apply(host: SimHost, action: Exclude<DispatchAction, { type: 'availability' }>) {
  const { biz, me } = host.context()
  const state = host.state()
  const request = host.visible().find((r) => r.view.id === action.requestId)
  if (!request) throw new PartnerError('not_found')
  const item = itemOf(state, request)
  // A technician is not told about other people's tasks.
  if (me.role === 'technician' && item.employeeId !== me.id) throw new PartnerError('not_found')

  const allowed = {
    claim: allows(me.role, 'offers.write'),
    assign: manages(me),
    release: manages(me) || item.employeeId === me.id,
    en_route: item.employeeId === me.id && allows(me.role, 'execution.write'),
    arrived: item.employeeId === me.id && allows(me.role, 'execution.write'),
  }[action.type]
  if (!allowed) throw new PartnerError('forbidden')
  if (action.expectedRevision !== item.revision) throw new PartnerError('conflict', 'stale')
  if (['closed', 'working', 'reported'].includes(item.progress))
    throw new PartnerError('conflict', 'state')

  const task: SimTask = {
    revision: item.revision + 1,
    employeeId: item.employeeId,
    progress: state.tasks?.[action.requestId]?.progress ?? 'assigned',
    updatedAt: iso(host.now()),
  }
  switch (action.type) {
    case 'claim':
      if (item.employeeId) throw new PartnerError('conflict', 'already_claimed')
      Object.assign(task, { employeeId: me.id, progress: 'assigned' })
      break
    case 'assign': {
      const target = biz.employees.find((e) => e.id === action.employeeId && e.state === 'active')
      const branch = action.branchId
      if (!target || target.role === 'viewer') throw new PartnerError('invalid', 'employeeId')
      if (
        branch &&
        (!biz.branches.some((b) => b.id === branch) ||
          (me.branchIds.length && !me.branchIds.includes(branch)) ||
          (target.branchIds.length && !target.branchIds.includes(branch)))
      )
        throw new PartnerError('invalid', 'branchId')
      Object.assign(task, { employeeId: target.id, progress: 'assigned' })
      request.view.branchId = branch
      break
    }
    case 'release':
      if (!item.employeeId) throw new PartnerError('conflict', 'state')
      Object.assign(task, { employeeId: null })
      break
    case 'en_route':
      if (item.state !== 'scheduled' || item.progress !== 'assigned')
        throw new PartnerError('conflict', 'state')
      task.progress = 'en_route'
      break
    case 'arrived':
      if (item.state !== 'scheduled' || item.progress !== 'en_route')
        throw new PartnerError('conflict', 'state')
      task.progress = 'arrived'
      break
  }
  state.tasks = { ...state.tasks, [action.requestId]: task }
}

function setAvailable(state: SimState, employeeId: string, available: boolean) {
  const others = (state.offDuty ?? []).filter((id) => id !== employeeId)
  state.offDuty = available ? others : [...others, employeeId]
}

/** The number the person has just proven, if the proof still stands. */
function proven(host: SimHost) {
  const proof = host.state().phoneProof
  if (!proof || Date.parse(proof.expiresAt) <= host.now()) throw new PartnerError('unauthorized')
  return proof.phone
}

function invitedAs(state: SimState, phone: string) {
  return Object.values(state.businesses).flatMap((biz) =>
    biz.employees
      .filter((e) => e.state === 'invited' && normalizePhone(e.phone) === phone)
      .map((employee) => ({ biz, employee })),
  )
}

export function simulatorDispatch(host: SimHost): DispatchGateway {
  const gateway: DispatchGateway = {
    boundTo: () => gateway,
    subscribe: host.subscribe,
    async snapshot() {
      await host.wait()
      return structuredClone(snapshotOf(host))
    },
    async act(raw, key) {
      await host.wait()
      const parsed = dispatchAction.safeParse(raw)
      if (!parsed.success) throw new PartnerError('invalid')
      const action = parsed.data
      const { me } = host.context()
      if (me.role === 'viewer') throw new PartnerError('forbidden')
      const receipt = host.replay('dispatch:' + key, action)
      if (!receipt.done) {
        if (action.type === 'availability') setAvailable(host.state(), me.id, action.available)
        else apply(host, action)
        receipt.record()
        host.commit()
      }
      return structuredClone(snapshotOf(host))
    },
    async invites(): Promise<TeamInvite[]> {
      await host.wait()
      return invitedAs(host.state(), proven(host)).map(({ biz, employee }) => ({
        inviteId: employee.id,
        businessName: biz.business.name,
        role: employee.role as TeamInvite['role'],
        expiresAt: host.state().phoneProof!.expiresAt,
      }))
    },
    async answerInvite(inviteId, accept) {
      await host.wait()
      const found = invitedAs(host.state(), proven(host)).find((i) => i.employee.id === inviteId)
      if (!found) throw new PartnerError('not_found')
      found.employee.state = accept ? 'active' : 'disabled'
      if (accept) {
        host.state().phoneProof = undefined
        await host.signIn(found.biz.business.id, found.employee.id)
      } else host.commit()
    },
    async registerDevice() {
      throw new PartnerError('unavailable')
    },
    async removeDevice() {
      throw new PartnerError('unavailable')
    },
  }
  return gateway
}
