/**
 * In-browser stand-in for the partner backend, used by the preview and the tests. It enforces the
 * rules the real backend must enforce: ownership, permissions, state transitions, expiry and
 * idempotency. Nothing here reaches WhatsApp, the engine or any customer.
 */
import {
  PartnerError,
  emailSignup,
  inviteCode,
  requestCommand,
  signup as signupSchema,
  workspaceAction,
  normalizePhone,
  type EmailResult,
  type EmailSignup,
  type InviteTarget,
  type ListQuery,
  type ListResult,
  type PartnerGateway,
  type PartnerRequest,
  type RequestCommand,
  type Session,
  type Signup,
  type Workspace,
  type WorkspaceAction,
  changesOffer,
  offerMark,
} from '../../../../../shared/contracts/partner'
import { applyCommand } from '../../domain/commands'
import { expire } from '../../domain/expiry'
import { dashboardOf } from '../../domain/metrics'
import { can } from '../../domain/machine'
import { actionPermission, allows, commandPermission } from '../../domain/permissions'
import { listOf, redact, seesBranch } from '../../domain/views'
import { applyAction } from './actions'
import { cleanEmail, identityFor, resendChallenge, startChallenge, takeCode } from './auth'
import { customerEvent, generate, type CustomerEvent } from './customer'
import { holderOf, simulatorDispatch } from './dispatch'
import { createPartner } from './partner'
import { DEMO_EMAIL, DEMO_INVITE, DEMO_INVITE_EXPIRED, iso, seed } from './seed'
import { browserStore, memoryStore, STORAGE_KEY, type Store } from './store'
import type { DispatchGateway } from '../dispatch'
import type { SimRequest, SimState } from './types'

const HOUR = 3_600_000
export { browserStore, memoryStore, STORAGE_KEY, type Store }
export type { CustomerEvent }
export { DEMO_EMAIL, DEMO_INVITE, DEMO_INVITE_EXPIRED }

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
  /** Task distribution and team invitations over the same made-up data. */
  readonly dispatch: DispatchGateway = simulatorDispatch({
    state: () => this.state,
    context: () => this.context(),
    visible: () => this.visible(),
    wait: () => this.wait(),
    now: () => this.now(),
    commit: () => this.commit(),
    signIn: (businessId, employeeId) => this.signIn(businessId, employeeId),
    subscribe: (listener) => this.subscribe(listener),
    replay: (key, payload) => this.replay(key, payload),
  })

  constructor({ store = memoryStore(), now = Date.now, latency = 0 }: Options = {}) {
    this.store = store
    this.now = now
    this.latency = latency
    this.state = this.load()
  }

  private load(): SimState {
    try {
      const saved = JSON.parse(this.store.read() ?? 'null') as SimState | null
      if (saved?.version === 3) return saved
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
    return this.state.requests.filter((r) => r.businessId === biz.business.id && seesBranch(me, r.view))
  }

  private find(requestId: string) {
    const found = this.visible().find((r) => r.view.id === requestId)
    // Same answer for "does not exist" and "belongs to someone else".
    if (!found) throw new PartnerError('not_found')
    return found
  }

  /** Applies response deadlines and offer validity. Returns true if anything changed. */
  tick() {
    let changed = false
    for (const { view } of this.state.requests) if (expire(view, this.now())) changed = true
    if (changed) this.commit()
    return changed
  }

  /** For the local test server: each browser has its own session over the same data. */
  get client(): Pick<SimState, 'session' | 'identity'> {
    return { session: this.state.session, identity: this.state.identity }
  }

  set client(value: Pick<SimState, 'session' | 'identity'>) {
    Object.assign(this.state, value)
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
    // No delay: like before, the session is gone as soon as this returns. Offline still fails.
    if (this.offline) throw new PartnerError('network')
    this.state.session = null
    this.state.identity = null
    this.commit()
  }

  // ---- email sign-in ----------------------------------------------------------------------

  /** A made-up address the preview can sign in with. */
  readonly demoEmail = DEMO_EMAIL
  readonly demoInvite = DEMO_INVITE

  /** Preview only: what the message would have said. */
  demoCode(challengeId: string) {
    return this.state.challenges[challengeId]?.code ?? ''
  }

  /** Saves even when the step throws, so wrong tries and limits are remembered. */
  private saving<T>(step: () => T) {
    try {
      return step()
    } finally {
      this.commit()
    }
  }

  async emailStart(email: string) {
    await this.wait()
    return this.saving(() => startChallenge(this.state, email, '', this.now()))
  }

  async emailResend(challengeId: string) {
    await this.wait()
    // A linking code belongs to the session that asked for it.
    const owner = this.state.challenges[challengeId]?.owner
    if (owner && (!this.currentSession() || owner !== JSON.stringify(this.me())))
      throw new PartnerError('expired', 'code_expired')
    return this.saving(() => resendChallenge(this.state, challengeId, this.now()))
  }

  async emailVerify(challengeId: string, code: string): Promise<EmailResult> {
    await this.wait()
    const email = this.saving(() => takeCode(this.state, challengeId, code, '', this.now()))
    const link = this.state.emails[email]
    if (link) {
      const member = this.state.businesses[link.businessId]?.employees.find(
        (e) => e.id === link.employeeId,
      )
      if (member?.state === 'disabled') {
        this.commit()
        throw new PartnerError('forbidden', 'member_disabled')
      }
      await this.signIn(link.businessId, link.employeeId)
      return { outcome: 'signed_in' }
    }
    this.state.identity = identityFor(email, this.now())
    this.commit()
    return { outcome: 'no_partner' }
  }

  async emailRegister(input: EmailSignup, key: string): Promise<Session> {
    await this.wait()
    const data = emailSignup.parse(input)
    const receipt = `register:${key}`
    const done = this.currentSession()
    if (done && this.state.receipts[receipt] === JSON.stringify(data)) return done
    const identity = this.state.identity
    if (!identity || Date.parse(identity.expiresAt) <= this.now())
      throw new PartnerError('unauthorized', 'identity_expired')
    const { email } = identity
    if (this.state.emails[email]) throw new PartnerError('conflict', 'already_registered')
    const member = createPartner(this.state, data, { whatsapp: '', email }, this.now())
    this.state.emails[email] = member
    this.state.identity = null
    this.state.receipts[receipt] = JSON.stringify(data)
    return this.signIn(member.businessId, member.employeeId)
  }

  private me() {
    const { session } = this.context()
    return { businessId: session.businessId, employeeId: session.employeeId }
  }

  async linkEmailStart(email: string) {
    await this.wait()
    const owner = JSON.stringify(this.me())
    return this.saving(() => startChallenge(this.state, email, owner, this.now()))
  }

  async linkEmailVerify(challengeId: string, code: string) {
    await this.wait()
    const me = this.me()
    const email = this.saving(() =>
      takeCode(this.state, challengeId, code, JSON.stringify(me), this.now()),
    )
    const held = this.state.emails[email]
    // Said only after the person proved the address is theirs, so it reveals nothing to others.
    if (held && JSON.stringify(held) !== JSON.stringify(me))
      throw new PartnerError('conflict', 'email_taken')
    const previous = this.emailOf(me)
    if (previous) delete this.state.emails[previous]
    this.state.emails[email] = me
    this.commit()
  }

  private emailOf(member: { businessId: string; employeeId: string }) {
    const found = Object.entries(this.state.emails).find(
      ([, m]) => m.businessId === member.businessId && m.employeeId === member.employeeId,
    )
    return found?.[0] ?? null
  }

  /** Simulates an invited person having proven their number, with no account signed in. */
  provePhone(input: string) {
    const phone = normalizePhone(input)
    if (!phone) throw new PartnerError('invalid', 'phone')
    this.state.session = null
    this.state.phoneProof = { phone, expiresAt: iso(this.now() + HOUR) }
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
    if (this.state.emails[cleanEmail(data.email)])
      throw new PartnerError('conflict', 'already_registered')
    const member = createPartner(this.state, data, { whatsapp: phone, email: data.email }, this.now())
    return this.signIn(member.businessId, member.employeeId)
  }

  // ---- invitations ------------------------------------------------------------------------

  async openInvite(code: string): Promise<InviteTarget> {
    await this.wait()
    this.tick()
    const { biz } = this.context()
    const invite = inviteCode.safeParse(code).success ? this.state.invites[code] : undefined
    // Another partner's invitation answers exactly like one that never existed.
    if (!invite || invite.businessId !== biz.business.id) throw new PartnerError('not_found')
    const { view } = this.find(invite.requestId)
    // Someone who already offered keeps following the request after the invitation lapses.
    if (!view.offers.length && (view.state === 'expired' || Date.parse(invite.expiresAt) <= this.now()))
      throw new PartnerError('expired', 'invite_expired')
    return { requestId: invite.requestId }
  }

  /** Preview only: the code the invitation for this request would carry. */
  inviteFor(requestId: string) {
    return Object.keys(this.state.invites).find((c) => this.state.invites[c].requestId === requestId)
  }

  // ---- reads ------------------------------------------------------------------------------

  async workspace(): Promise<Workspace> {
    await this.wait()
    const { biz, me } = this.context()
    const loginEmail = this.emailOf({ businessId: biz.business.id, employeeId: me.id })
    return redact({ ...structuredClone(biz), loginEmail }, me)
  }

  async dashboard() {
    await this.wait()
    this.tick()
    const figures = dashboardOf(
      this.visible().map((r) => r.view),
      this.now(),
    )
    return structuredClone({ ...figures, intake: this.intake() })
  }

  /** A partner with no number has no way to be sent a request. */
  private intake() {
    const { session } = this.context()
    const { whatsapp } = this.state.businesses[session.businessId].business.contacts
    return whatsapp ? undefined : ('off' as const)
  }

  async list(query: ListQuery): Promise<ListResult> {
    await this.wait()
    this.tick()
    const all = this.visible().map((r) => r.view)
    return structuredClone({ ...listOf(all, query, this.now()), intake: this.intake() })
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

  async command(
    requestId: string,
    raw: RequestCommand,
    key: string,
    seen?: string,
  ): Promise<PartnerRequest> {
    await this.wait()
    this.tick()
    const parsed = requestCommand.safeParse(raw)
    if (!parsed.success) throw new PartnerError('invalid')
    const command = parsed.data
    const { me } = this.context()
    if (!allows(me.role, commandPermission(command.type))) throw new PartnerError('forbidden')
    const request = this.find(requestId)
    const { view } = request
    const holder = holderOf(this.state, requestId)
    if (me.role === 'technician' && holder && holder !== me.id && command.type !== 'view')
      throw new PartnerError('forbidden')
    const receipt = this.replay(key, [requestId, command])
    if (receipt.done) return structuredClone(view)
    if (seen !== undefined && changesOffer(command.type) && seen !== offerMark(view.offers))
      throw new PartnerError('conflict', 'offer_changed')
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
