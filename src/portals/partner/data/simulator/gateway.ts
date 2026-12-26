/**
 * In-browser stand-in for the partner backend, used by the preview and the tests. It enforces the
 * rules the real backend must enforce: ownership, permissions, state transitions, expiry and
 * idempotency. Nothing here reaches WhatsApp, the engine or any customer.
 */
import {
  PartnerError,
  requestCommand,
  signup as signupSchema,
  workspaceAction,
  normalizePhone,
  type ListQuery,
  type ListResult,
  type PartnerGateway,
  type PartnerRequest,
  type RequestCommand,
  type Session,
  type Signup,
  type Workspace,
  type WorkspaceAction,
} from '../../../../../shared/contracts/partner'
import { countBuckets, matchesBucket, matchesSearch, sortRequests } from '../../domain/buckets'
import { dashboardOf } from '../../domain/metrics'
import { activeOffer, can } from '../../domain/machine'
import { actionPermission, allows, commandPermission } from '../../domain/permissions'
import { applyAction } from './actions'
import { applyCommand } from './commands'
import { customerEvent, generate, type CustomerEvent } from './customer'
import { event, hoursAll, iso, nextId, seed } from './seed'
import { browserStore, memoryStore, STORAGE_KEY, type Store } from './store'
import type { SimRequest, SimState } from './types'

const HOUR = 3_600_000
export { browserStore, memoryStore, STORAGE_KEY, type Store }
export type { CustomerEvent }

type Options = { store?: Store; now?: () => number; latency?: number }

export class SimulatorGateway implements PartnerGateway {
  readonly mode = 'simulation' as const
  private state: SimState
  private listeners = new Set<() => void>()
  private store: Store
  private now: () => number
  private latency: number
  /** When true every call fails as if the connection dropped. */
  offline = false

  constructor({ store = memoryStore(), now = Date.now, latency = 0 }: Options = {}) {
    this.store = store
    this.now = now
    this.latency = latency
    this.state = this.load()
  }

  private load(): SimState {
    try {
      const saved = JSON.parse(this.store.read() ?? 'null') as SimState | null
      if (saved?.version === 1) return saved
    } catch {
      /* corrupt preview data is replaced */
    }
    return seed(this.now())
  }

  private commit() {
    this.store.write(JSON.stringify(this.state))
    for (const listener of this.listeners) listener()
  }

  /** Another tab changed the data. */
  reload() {
    this.state = this.load()
    for (const listener of this.listeners) listener()
  }

  reset() {
    this.state = seed(this.now())
    this.commit()
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private async wait() {
    if (this.latency) await new Promise((done) => setTimeout(done, this.latency))
    if (this.offline) throw new PartnerError('network')
  }

  private currentSession() {
    const s = this.state.session
    return s && Date.parse(s.expiresAt) > this.now() ? s : null
  }

  private context() {
    const session = this.currentSession()
    const biz = session && this.state.businesses[session.businessId]
    const me = biz?.employees.find((e) => e.id === session!.employeeId)
    if (!session || !biz || !me || me.state === 'disabled') throw new PartnerError('unauthorized')
    return { session, biz, me }
  }

  /** Requests of the signed-in business that this employee's branches may see. */
  private visible(): SimRequest[] {
    const { biz, me } = this.context()
    return this.state.requests.filter(
      (r) =>
        r.businessId === biz.business.id &&
        (!me.branchIds.length || !r.view.branchId || me.branchIds.includes(r.view.branchId)),
    )
  }

  private find(requestId: string) {
    const found = this.visible().find((r) => r.view.id === requestId)
    // Same answer for "does not exist" and "belongs to someone else".
    if (!found) throw new PartnerError('not_found')
    return found
  }

  /** Applies response deadlines and offer validity. Returns true if anything changed. */
  tick() {
    const now = this.now()
    let changed = false
    for (const { view } of this.state.requests) {
      if (!['new', 'open', 'offered', 'negotiating'].includes(view.state)) continue
      const offer = activeOffer(view)
      if (offer && Date.parse(offer.validUntil) <= now) {
        offer.state = 'expired'
        view.events.push(event('offer_expired', now, 'system'))
        view.state = 'open'
        if (view.discountRequest) view.discountRequest.answered = true
        changed = true
      }
      if (!activeOffer(view) && Date.parse(view.respondBy) <= now) {
        view.state = 'expired'
        view.events.push(event('expired', now, 'system'))
        changed = true
      }
      if (changed) view.updatedAt = iso(now)
    }
    if (changed) this.commit()
    return changed
  }

  // ---- session ---------------------------------------------------------------------------

  async session() {
    await this.wait()
    return this.currentSession()
  }

  demoAccounts() {
    return Object.values(this.state.businesses).map((b) => ({
      businessId: b.business.id,
      name: b.business.name,
      people: b.employees
        .filter((e) => e.state === 'active')
        .map((e) => ({ id: e.id, name: e.name, role: e.role })),
    }))
  }

  findByPhone(phone: string) {
    return Object.values(this.state.businesses).find((b) => b.business.contacts.whatsapp === phone)
      ?.business.id
  }

  async signIn(businessId: string, employeeId?: string): Promise<Session> {
    await this.wait()
    const biz = this.state.businesses[businessId]
    const me = biz?.employees.find((e) => (employeeId ? e.id === employeeId : e.role === 'owner'))
    if (!biz || !me || me.state === 'disabled') throw new PartnerError('unauthorized')
    this.state.session = {
      businessId,
      employeeId: me.id,
      role: me.role,
      expiresAt: iso(this.now() + 12 * HOUR),
    }
    this.commit()
    return this.state.session
  }

  async signOut() {
    this.state.session = null
    this.commit()
  }

  /** Simulates the WhatsApp verification step having succeeded. */
  async register(input: Signup): Promise<Session> {
    await this.wait()
    const data = signupSchema.parse(input)
    const phone = normalizePhone(data.phone)
    if (!phone) throw new PartnerError('invalid', 'phone')
    if (Object.values(this.state.businesses).some((b) => b.business.contacts.whatsapp === phone))
      throw new PartnerError('conflict', 'phone_taken')
    const id = nextId('biz')
    const owner = `${id}_e1`
    const base = seed(this.now()).businesses.biz_b
    this.state.businesses[id] = {
      ...base,
      business: {
        ...base.business,
        id,
        type: data.type,
        name: data.name,
        description: '',
        fields: [data.service],
        coverage: [{ city: data.city, districts: [] }],
        hours: hoursAll(),
        contacts: { whatsapp: phone, phone: '', email: data.email, website: '', social: '' },
        consentAt: null,
        receiving: false,
      },
      branches: [],
      employees: [{ id: owner, name: data.name, phone, role: 'owner', branchIds: [], state: 'active' }],
      services: [],
      notifications: [
        { id: nextId('nt'), kind: 'system', requestId: null, at: iso(this.now()), read: false },
      ],
    }
    return this.signIn(id, owner)
  }

  // ---- reads ------------------------------------------------------------------------------

  async workspace(): Promise<Workspace> {
    await this.wait()
    const { biz, me } = this.context()
    const copy = structuredClone(biz)
    if (!allows(me.role, 'team.manage'))
      copy.employees = copy.employees.map((e) =>
        e.id === me.id ? e : { ...e, phone: '••••' + e.phone.slice(-3) },
      )
    if (!allows(me.role, 'catalog.write'))
      copy.services = copy.services.map((s) => ({ ...s, minPrice: 0 }))
    return copy
  }

  async dashboard() {
    await this.wait()
    this.tick()
    return structuredClone(
      dashboardOf(
        this.visible().map((r) => r.view),
        this.now(),
      ),
    )
  }

  async list(query: ListQuery): Promise<ListResult> {
    await this.wait()
    this.tick()
    const now = this.now()
    const all = this.visible().map((r) => r.view)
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
    return structuredClone({
      items: matched.slice(query.offset, query.offset + query.limit),
      total: matched.length,
      counts: countBuckets(scoped, now),
      cities: [...new Set(all.map((r) => r.area.city))].sort(),
    })
  }

  async get(requestId: string): Promise<PartnerRequest> {
    await this.wait()
    this.tick()
    return structuredClone(this.find(requestId).view)
  }

  // ---- writes -----------------------------------------------------------------------------

  /** Returns true when this exact write already happened. Reusing a key for another one fails. */
  private replay(key: string, payload: unknown) {
    const { session } = this.context()
    const scoped = `${session.businessId}:${key}`
    const print = JSON.stringify(payload)
    const known = this.state.receipts[scoped]
    if (known === undefined)
      return { done: false, record: () => void (this.state.receipts[scoped] = print) }
    if (known !== print) throw new PartnerError('conflict', 'key_reused')
    return { done: true, record: () => {} }
  }

  async command(requestId: string, raw: RequestCommand, key: string): Promise<PartnerRequest> {
    await this.wait()
    this.tick()
    const parsed = requestCommand.safeParse(raw)
    if (!parsed.success) throw new PartnerError('invalid')
    const command = parsed.data
    const { me } = this.context()
    if (!allows(me.role, commandPermission(command.type))) throw new PartnerError('forbidden')
    const request = this.find(requestId)
    const { view } = request
    const receipt = this.replay(key, [requestId, command])
    if (receipt.done) return structuredClone(view)
    if (!can(view, command.type)) {
      throw new PartnerError(view.state === 'expired' ? 'expired' : 'conflict', 'state')
    }
    if (command.type === 'view' && view.state !== 'new') return structuredClone(view)
    applyCommand(view, command, this.now())
    // The customer's earlier consent decides whether the address is shared once the visit is agreed.
    if (command.type === 'confirm_appointment' && request.customer.consentsPhone)
      view.exactLocation = { label: request.customer.location, sharedAt: iso(this.now()) }
    view.updatedAt = iso(this.now())
    receipt.record()
    this.commit()
    return structuredClone(view)
  }

  async act(raw: WorkspaceAction, key: string): Promise<Workspace> {
    await this.wait()
    const parsed = workspaceAction.safeParse(raw)
    if (!parsed.success) throw new PartnerError('invalid', parsed.error.issues[0]?.path.join('.'))
    const action = parsed.data
    const { biz, me } = this.context()
    if (!allows(me.role, actionPermission(action.type))) throw new PartnerError('forbidden')
    const receipt = this.replay(key, action)
    if (!receipt.done) {
      const find = (requestId: string) => this.find(requestId)
      applyAction({ state: this.state, biz, actor: me.name, now: this.now(), find }, action)
      receipt.record()
      this.commit()
    }
    return this.workspace()
  }

  // ---- preview controls ------------------------------------------------------------------

  /** Returns the affected request id, or null if the event does not apply. */
  simulate(kind: CustomerEvent, requestId?: string): string | null {
    const made = customerEvent(this.state, this.context().biz, this.now(), kind, requestId)
    if (!made) return null
    // An expiry is applied by the same clock rule as a natural one.
    if (kind === 'expire') this.tick()
    this.commit()
    return made
  }

  generate(count: number) {
    generate(this.state, this.context().biz, this.now(), count)
    this.commit()
  }
}
