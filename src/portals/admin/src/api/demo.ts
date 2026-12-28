import {
  ACTIONS, ApiError, ATTENTION, MFA_PERMISSIONS, OWNER_ONLY, PERMISSIONS, RESOURCE_PERMISSION, ROLES, ROLE_PERMISSIONS, TERMINAL,
  MIN_PASSWORD, buildOverview, linkStates, type Overview, type OverviewQuery, type ActionInput, type AdminApi, type Enrollment, type Alert, type AuditEntry, type Budget, type CostCategory, type LoginEvent, type Page,
  type Permission, type PlaygroundResult, type Query, type RequestDetail, type Resource, type Resources, type Role,
  type Partner, type ServiceRequest, type Section, type Session, type Records, type Staff, type StaffSession, type SystemStatus, type User,
} from '../../../../../shared/contracts/admin/index.js'
import { runQuery, statusCounts } from './query.js'
import { DAY, rng, seed, type Db, type SeedSize } from './seed.js'

export const maskPhone = (phone: string) => (phone.length > 6 ? `${phone.slice(0, 5)}•••••${phone.slice(-2)}` : '•••')
/** Removes long digit runs (phones, ids) from free text before it is shown. */
export const scrub = (text: string) => text.replace(/[\d٠-٩]{7,}/g, '•••')

import { base32Encode, totpMatches } from './totp.js'
const SEARCHABLE: Record<Resource, readonly string[]> = {
  requests: ['id', 'userId', 'city', 'category', 'need'], users: ['id', 'city', 'language', 'country'],
  partners: ['id', 'name', 'city', 'services'], messages: ['id', 'requestId', 'failure'], aiCalls: ['id', 'requestId', 'dialect', 'language'],
  tickets: ['id', 'subjectId', 'requestId', 'cause'], staff: ['name', 'email', 'role'], sessions: ['staffId', 'ip', 'device'],
  logins: ['staffId', 'ip'], audit: ['actorId', 'action', 'target', 'reason'], costs: ['category', 'source'], budgets: ['category'],
}

export interface DemoOptions {
  now?: () => number
  size?: SeedSize
  online?: () => boolean
}

/**
 * In-memory stand-in for the admin server. It enforces permissions, MFA, redaction, idempotency and auditing the
 * way the real server must. It runs in the browser, so it is a behaviour reference, NOT a security boundary.
 */
const COST_NAMES = {
  openai: { ar: 'OpenAI', en: 'OpenAI' },
  whatsapp: { ar: 'واتساب', en: 'WhatsApp' },
  search: { ar: 'البحث', en: 'Search' },
  calls: { ar: 'المكالمات', en: 'Calls' },
  hosting: { ar: 'الاستضافة', en: 'Hosting' },
}

/** Shown on the demo login screen. It opens generated data only and exists in demo builds only. */
export const DEMO_PASSWORD = 'demo-only-2026'
const SESSION_MS = 8 * 3_600_000
const CHALLENGE_MS = 5 * 60_000
const LOCK_MS = 15 * 60_000
const MAX_TRIES = 5
const INVITE_MS = 72 * 3_600_000
const EMAIL = /^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/

const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
const sixDigits = () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0')

export class DemoAdminApi implements AdminApi {
  readonly db: Db
  private now: () => number
  private online: () => boolean
  private actorId = ''
  private mfa = false
  private sessionId = ''
  private expiresAt = 0
  private challenges = new Map<string, { staffId: string; code: string; expiresAt: number }>()
  private passwords = new Map<string, string>()
  private invites = new Map<string, { token: string; expiresAt: number }>()
  private enrollments = new Map<string, { staffId: string; password: string; code: string; secret: string; expiresAt: number; tries: number }>()
  private failures = new Map<string, { count: number; lockedUntil: number }>()
  private counter = 0
  private matrix = Object.fromEntries(ROLES.map((r) => [r, [...ROLE_PERMISSIONS[r]]])) as Record<Role, Permission[]>
  private audit: AuditEntry[] = []
  private done = new Map<string, string>()
  private sessions: StaffSession[]
  private logins: LoginEvent[]
  private budgets: Budget[] = (['openai', 'whatsapp', 'search', 'calls', 'hosting'] as const).map((category, i) => ({ category, monthlyUsd: [150, 180, 90, 30, 40][i]!, version: 1 }))

  constructor(options: DemoOptions = {}) {
    this.now = options.now ?? Date.now
    this.online = options.online ?? (() => true)
    this.db = seed(this.now(), options.size)
    const r = rng(11)
    this.sessions = this.db.staff.slice(0, 4).map((s, i) => ({ id: `SS-${i + 1}`, staffId: s.id, startedAt: this.now() - r.int(1, 20) * 3_600_000, ip: `192.0.2.${r.int(2, 250)}`, device: r.pick(['Chrome / macOS', 'Safari / iPhone', 'Edge / Windows']) }))
    this.logins = Array.from({ length: 40 }, (_, i) => ({ id: `L-${i}`, staffId: r.pick(this.db.staff).id, at: this.now() - i * 5_400_000, result: r.chance(0.85) ? 'ok' : r.pick(['failed', 'mfa_failed'] as const), ip: `192.0.2.${r.int(2, 250)}` }))
  }

  /** Test helper: opens a session without the login screens. A real server has no equivalent. */
  demoSignIn(role: Role, mfaVerified = true) {
    this.close()
    this.open(this.db.staff.find((s) => s.role === role && s.active && !s.invited)!.id)
    this.mfa = mfaVerified
  }

  /** Demo stand-in for the employee's authenticator app. */
  demoCode(challengeId: string) {
    return (this.challenges.get(challengeId) ?? this.enrollments.get(challengeId))?.code
  }

  private open(staffId: string) {
    this.actorId = staffId
    this.mfa = true
    this.sessionId = `SS-new-${++this.counter}`
    this.expiresAt = this.now() + SESSION_MS
    this.sessions = [{ id: this.sessionId, staffId, startedAt: this.now(), ip: '192.0.2.1', device: 'Demo browser' }, ...this.sessions]
  }

  private close() {
    this.sessions = this.sessions.filter((s) => s.id !== this.sessionId)
    this.actorId = this.sessionId = ''
    this.mfa = false
    this.expiresAt = 0
  }

  private reachable() {
    for (const [id, pending] of this.enrollments) if (pending.expiresAt <= this.now()) this.enrollments.delete(id)
    if (!this.online()) throw new ApiError('offline')
  }

  private loginEvent(staffId: string, result: LoginEvent['result']) {
    this.logins = [{ id: `L-new-${++this.counter}`, staffId, at: this.now(), result, ip: '192.0.2.1' }, ...this.logins]
  }

  private locked(key: string) {
    return (this.failures.get(key)?.lockedUntil ?? 0) > this.now()
  }

  /** Counts a failed attempt and reports whether it locked the account. */
  private failed(key: string) {
    const count = (this.failures.get(key)?.count ?? 0) + 1
    const lock = count >= MAX_TRIES
    this.failures.set(key, { count: lock ? 0 : count, lockedUntil: lock ? this.now() + LOCK_MS : 0 })
    return lock
  }

  /** Demo stand-in for the invitation email. A real server never returns the token to anyone. */
  demoInvites() {
    return this.db.staff.flatMap((s) => (s.invited && s.active && this.invites.has(s.id) ? [{ email: s.email, token: this.invites.get(s.id)!.token }] : []))
  }

  private invited(value: string) {
    return this.db.staff.find((s) => s.invited && s.active && this.invites.get(s.id)?.token === value && this.invites.get(s.id)!.expiresAt > this.now())
  }

  async acceptInvite(value: string, password: string): Promise<Enrollment> {
    this.reachable()
    const staff = this.invited(value.trim())
    // Unknown, used, cancelled and expired invitations are indistinguishable.
    if (!staff) throw new ApiError('bad_invite')
    if (password.length < MIN_PASSWORD) throw new ApiError('weak_password')
    // One live secret per invitation: starting again discards the previous one.
    this.dropEnrollments(staff.id)
    const enrollmentId = `EN-${token()}`
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)))
    const expiresAt = this.now() + CHALLENGE_MS
    this.enrollments.set(enrollmentId, { staffId: staff.id, password, code: sixDigits(), secret, expiresAt, tries: 0 })
    return { enrollmentId, email: staff.email, secret, expiresInSeconds: CHALLENGE_MS / 1000 }
  }

  private dropEnrollments(staffId: string) {
    for (const [id, pending] of this.enrollments) if (pending.staffId === staffId) this.enrollments.delete(id)
  }

  async cancelEnrollment(enrollmentId: string) {
    this.reachable()
    this.enrollments.delete(enrollmentId)
  }

  async confirmEnrollment(enrollmentId: string, code: string) {
    this.reachable()
    const secret = this.enrollments.get(enrollmentId)?.secret
    // The code from a real authenticator app (scanned QR), or the one the demo shows on screen.
    const fromApp = secret !== undefined && (await totpMatches(secret, code.trim(), this.now()))
    // Nothing below yields, so two confirmations cannot both succeed.
    const pending = this.enrollments.get(enrollmentId)
    const staff = pending && this.db.staff.find((s) => s.id === pending.staffId && s.invited && s.active)
    if (!pending || !staff || !((this.invites.get(staff.id)?.expiresAt ?? 0) > this.now()) || pending.expiresAt <= this.now()) {
      this.enrollments.delete(enrollmentId)
      throw new ApiError('expired')
    }
    if (code.trim() !== pending.code && !fromApp) {
      if (++pending.tries >= MAX_TRIES) {
        this.enrollments.delete(enrollmentId)
        throw new ApiError('expired')
      }
      throw new ApiError('bad_code')
    }
    this.passwords.set(staff.id, pending.password)
    staff.invited = false
    staff.mfaEnrolled = true
    staff.version++
    this.invites.delete(staff.id)
    this.dropEnrollments(staff.id)
    this.audit.unshift({ id: `AU-${this.audit.length + 1}`, at: this.now(), actorId: staff.id, role: staff.role, action: 'staff.activate', target: staff.id, reason: 'invitation accepted', result: 'ok' })
  }

  async login(email: string, password: string) {
    this.reachable()
    const key = email.trim().toLowerCase()
    if (this.locked(key)) throw new ApiError('locked')
    const staff = this.db.staff.find((s) => s.email.toLowerCase() === key && s.active && !s.invited)
    if (!staff || password !== (this.passwords.get(staff.id) ?? DEMO_PASSWORD)) {
      if (staff) this.loginEvent(staff.id, 'failed')
      // One answer for unknown, disabled and wrong password, so accounts cannot be discovered.
      throw new ApiError(this.failed(key) ? 'locked' : 'bad_credentials')
    }
    const challengeId = `CH-${token()}`
    const expiresAt = this.now() + CHALLENGE_MS
    this.challenges.set(challengeId, { staffId: staff.id, code: sixDigits(), expiresAt })
    return { challengeId, expiresAt }
  }

  async verifyCode(challengeId: string, code: string): Promise<Session> {
    this.reachable()
    const challenge = this.challenges.get(challengeId)
    if (!challenge || challenge.expiresAt <= this.now() || !this.db.staff.some((s) => s.id === challenge.staffId && s.active)) {
      this.challenges.delete(challengeId)
      throw new ApiError('expired')
    }
    const key = this.db.staff.find((s) => s.id === challenge.staffId)!.email.toLowerCase()
    if (this.locked(key)) throw new ApiError('locked')
    if (code.trim() !== challenge.code) {
      this.loginEvent(challenge.staffId, 'mfa_failed')
      // Wrong codes share the account's counter, so a new challenge does not give new guesses.
      if (this.failed(key)) {
        this.challenges.delete(challengeId)
        throw new ApiError('locked')
      }
      throw new ApiError('bad_code')
    }
    this.challenges.delete(challengeId)
    this.open(challenge.staffId)
    this.failures.delete(this.actor.email.toLowerCase())
    this.actor.lastLoginAt = this.now()
    this.loginEvent(challenge.staffId, 'ok')
    return this.session()
  }

  async logout() {
    this.reachable()
    this.close()
  }

  private get actor(): Staff {
    return this.db.staff.find((s) => s.id === this.actorId)!
  }
  private allows(permission: Permission) {
    return this.actor.active && this.matrix[this.actor.role].includes(permission)
  }
  private connected() {
    this.reachable()
    // Expired, revoked and disabled all look the same: no session.
    if (!this.actorId || this.expiresAt <= this.now() || !this.actor.active || !this.sessions.some((s) => s.id === this.sessionId)) {
      this.close()
      throw new ApiError('unauthenticated')
    }
  }
  private require(permission: Permission) {
    this.connected()
    if (!this.allows(permission)) throw new ApiError('forbidden', permission)
  }
  private log(action: string, target: string, reason: string, result: AuditEntry['result']) {
    this.audit.unshift({ id: `AU-${this.audit.length + 1}`, at: this.now(), actorId: this.actorId, role: this.actor.role, action, target, reason, result })
  }

  async session(): Promise<Session> {
    this.connected()
    const { id, name, role } = this.actor
    return { staffId: id, name, role, permissions: [...this.matrix[role]], mfaVerified: this.mfa, expiresAt: this.expiresAt, basis: 'demo' }
  }
  async roles() {
    this.require('staff.view')
    return structuredClone(this.matrix)
  }

  private redactRequest = (r: ServiceRequest) => ({ ...r, need: scrub(r.need), costUsd: this.allows('finance.view') ? r.costUsd : 0, hasOffers: r.offersCount > 0 ? 'yes' : 'no' })
  private redactUser = ({ name: _name, ...u }: User) => ({ ...u, phone: maskPhone(u.phone), costUsd: this.allows('finance.view') ? u.costUsd : 0 })
  /** A company's name only, as the server does: a person's is not sent. */
  private redactPartner = ({ name, ...p }: Partner): Omit<Partner, 'name'> & { name?: string } => (p.kind === 'company' ? { ...p, name } : p)

  private rows(resource: Resource): object[] {
    const db = this.db
    switch (resource) {
      case 'requests': return db.requests.map(this.redactRequest)
      case 'users': return db.users.map((u) => ({ ...this.redactUser(u), abusive: u.abuseFlags > 0 ? 'yes' : 'no', complained: u.complaints > 0 ? 'yes' : 'no' }))
      case 'partners': return db.partners.map((p) => ({ ...this.redactPartner(p), responsive: p.status === 'verified' && (p.responseRate < 40 || this.now() - p.lastResponseAt > 7 * DAY) ? 'no' : 'yes' }))
      case 'messages': return db.messages
      case 'aiCalls': return db.aiCalls.map((c) => ({ ...c, rated: c.userRating ? 'yes' : 'no' }))
      case 'tickets': return db.tickets
      case 'staff': return db.staff
      case 'sessions': return this.sessions
      case 'logins': return this.logins
      case 'audit': return this.audit
      case 'costs': return db.costs
      case 'budgets': return this.budgets
    }
  }

  async list<R extends Resource>(resource: R, query: Query = {}): Promise<Page<Resources[R]>> {
    this.require(RESOURCE_PERMISSION[resource])
    // Redact first, then search: hidden values must not be discoverable by probing.
    const rows = this.rows(resource)
    const page = runQuery(rows, query, SEARCHABLE[resource]) as Page<Resources[R]>
    return resource === 'requests' ? { ...page, counts: statusCounts(rows) } : page
  }

  /** The same definitions and permissions as the server layer. Every list exists here, so only permissions close a card. */
  async overview(query: OverviewQuery = {}): Promise<Overview> {
    this.require('dashboard.view')
    const db = this.db
    const ok = <T,>(rows: T[]) => ({ state: 'ok' as const, rows, asOf: this.now(), since: 0 })
    return buildOverview({
      requests: ok(db.requests), users: ok(db.users), partners: ok(db.partners), ratings: ok(db.aiCalls),
      costs: this.allows('finance.view') ? ok(db.costs) : { state: 'forbidden' },
    }, query, this.now(), linkStates(this.matrix[this.actor.role], () => 'open'))
  }

  /** Only the fields the other screens count; the server build has no such rows yet. */
  async records(): Promise<Records> {
    this.require('dashboard.view')
    const db = this.db
    const ok = <T,>(rows: T[]) => ({ state: 'ok' as const, rows, asOf: this.now(), since: 0 })
    const only = <T,>(permission: Permission, rows: () => T[]): Section<T> => (this.allows(permission) ? ok(rows()) : { state: 'forbidden' })
    return {
      requests: ok(db.requests.map(({ id, userId, createdAt, updatedAt, completedAt, status, category, city, firstResponseMs, offersCount }) => ({ id, userId, createdAt, updatedAt, completedAt, status, category, city, firstResponseMs, offersCount }))),
      users: ok(db.users.map(({ id, createdAt }) => ({ id, createdAt }))),
      partners: ok(db.partners.map(({ id, status, available, coverage, services }) => ({ id, status, available, coverage, services }))),
      aiCalls: only('ai.view', () => db.aiCalls),
      messages: only('comms.view', () => db.messages.map((m) => (this.allows('finance.view') ? m : { ...m, costUsd: 0 }))),
      costs: only('finance.view', () => db.costs),
    }
  }

  /** The demo has one set of invented records and no index. */
  async indexInUse() {
    return {}
  }

  async request(id: string): Promise<RequestDetail> {
    this.require('requests.view')
    const req = this.db.requests.find((r) => r.id === id)
    if (!req) throw new ApiError('not_found')
    const user = this.db.users.find((u) => u.id === req.userId)!
    const r = rng(Number(id.slice(2)))
    const local = this.db.partners.filter((p) => p.status === 'verified' && p.coverage.includes(req.city))
    const reached = !['new', 'understanding', 'searching'].includes(req.status)
    const chosen = reached ? local.slice(r.int(0, Math.max(local.length - 3, 0))).slice(0, 3) : []
    const at = (minutes: number) => req.createdAt + minutes * 60_000
    const contacts = chosen.map((p, i) => ({ partnerId: p.id, partnerName: this.redactPartner(p).name, messageId: `M-${id}-${i}`, status: r.pick(['accepted', 'sent', 'delivered', 'read'] as const), at: at(5 + i) }))
    const offers = chosen.slice(0, req.offersCount).map((p, i) => ({ partnerName: this.redactPartner(p).name, price: r.int(8, 90) * 10, currency: 'SAR', at: at(40 + i * 7), note: 'شامل الزيارة (تجريبي)' }))
    const messages = this.db.messages.filter((m) => m.requestId === id)
    const errors = [
      ...messages.filter((m) => m.status === 'failed').map((m) => ({ at: m.at, code: 'message_failed', text: m.failure ?? '' })),
      ...(req.stuckReason ? [{ at: req.attentionSince!, code: 'stalled', text: req.stuckReason }] : []),
    ]
    const approvals = req.status === 'awaiting_approval' || ['coordinated', 'in_progress', 'completed'].includes(req.status)
      ? [{ at: at(60), what: 'التواصل مع الجهة المختارة', decision: req.status === 'awaiting_approval' ? ('pending' as const) : ('approved' as const) }]
      : []
    const staffEvents = this.audit.filter((a) => a.target === id && a.result === 'ok').map((a) => ({ at: a.at, kind: 'staff' as const, text: `${a.action} — ${a.reason}` }))
    return {
      ...this.redactRequest(req),
      understanding: { goal: req.category, city: req.city, budget: r.chance(0.4) ? `${r.int(2, 20) * 50} SAR` : undefined, confidence: r.int(55, 99) / 100 },
      customer: { phone: maskPhone(user.phone) },
      searches: req.status === 'new' ? [] : [{ at: at(2), query: `${req.category} في ${req.city}`, results: local.length }],
      contacts, offers,
      negotiations: req.status === 'negotiating' && offers[0] ? [{ at: at(55), text: `طلب تخفيض على عرض ${offers[0].partnerName ?? 'الجهة'}` }] : [],
      approvals,
      appointments: ['coordinated', 'in_progress', 'completed'].includes(req.status) ? [{ at: at(24 * 60), what: 'موعد الزيارة' }] : [],
      errors,
      costs: this.allows('finance.view')
        ? [{ category: 'openai', amountUsd: req.costUsd * 0.4, basis: 'demo' }, { category: 'whatsapp', amountUsd: req.costUsd * 0.45, basis: 'demo' }, { category: 'search', amountUsd: req.costUsd * 0.15, basis: 'demo' }]
        : [],
      timeline: [
        { at: req.createdAt, kind: 'message' as const, text: 'وصلت رسالة العميل' },
        { at: at(1), kind: 'status' as const, text: 'فهم الذكاء الطلب' },
        ...(req.status === 'new' ? [] : [{ at: at(2), kind: 'search' as const, text: `بحث: ${local.length} جهة` }]),
        ...contacts.map((c) => ({ at: c.at, kind: 'message' as const, text: `تواصل مع ${c.partnerName ?? c.partnerId}` })),
        ...offers.map((o) => ({ at: o.at, kind: 'offer' as const, text: `عرض ${o.price} ${o.currency} من ${o.partnerName ?? 'الجهة'}` })),
        ...errors.map((e) => ({ at: e.at, kind: 'error' as const, text: e.text })),
        ...staffEvents,
      ].sort((a, b) => a.at - b.at),
    }
  }

  async revealContact(userId: string, reason: string) {
    this.require('pii.reveal')
    if (!this.mfa) throw new ApiError('mfa_required')
    if (reason.trim().length < 5) throw new ApiError('invalid', 'reason')
    const user = this.db.users.find((u) => u.id === userId)
    if (!user) throw new ApiError('not_found')
    this.log('pii.reveal', userId, reason.trim(), 'ok')
    return { name: user.name, phone: user.phone }
  }

  async act(input: ActionInput) {
    this.connected()
    const permission = ACTIONS[input.action]
    const reason = input.reason.trim()
    const fail = (error: ApiError, result: AuditEntry['result'] = 'rejected'): never => {
      this.log(input.action, input.targetId, reason, result)
      throw error
    }
    if (!permission || !this.allows(permission)) fail(new ApiError('forbidden', permission), 'denied')
    if (MFA_PERMISSIONS.includes(permission) && !this.mfa) fail(new ApiError('mfa_required'), 'denied')
    if (reason.length < 5) fail(new ApiError('invalid', 'reason'))
    if (!input.idempotencyKey) fail(new ApiError('invalid', 'idempotencyKey'))

    const key = `${this.actorId}:${input.idempotencyKey}`
    const fingerprint = JSON.stringify([input.action, input.targetId, input.value ?? ''])
    const seen = this.done.get(key)
    if (seen !== undefined) return seen === fingerprint ? { replayed: true } : fail(new ApiError('conflict', 'idempotency key reused'))

    try {
      this.apply(input, reason)
    } catch (error) {
      if (error instanceof ApiError) fail(error)
      throw error
    }
    this.done.set(key, fingerprint)
    this.log(input.action, input.targetId, reason, 'ok')
    return { replayed: false }
  }

  private find<T extends { id: string; version: number }>(rows: T[], input: ActionInput): T {
    const row = rows.find((x) => x.id === input.targetId)
    if (!row) throw new ApiError('not_found')
    if (input.expectedVersion !== undefined && row.version !== input.expectedVersion) throw new ApiError('conflict')
    return row
  }

  private assignee(staffId: string | undefined) {
    const staff = this.db.staff.find((s) => s.id === staffId && s.active && !s.invited)
    if (!staff) throw new ApiError('invalid', 'assignee')
    // Assigning work to a colleague needs staff visibility; anyone may take it themselves.
    if (staff.id !== this.actorId && !this.allows('staff.view')) throw new ApiError('forbidden', 'staff.view')
    return staff.id
  }

  private apply(input: ActionInput, reason: string) {
    const invalid = (why = 'state'): never => {
      throw new ApiError('invalid', why)
    }
    const { action, value } = input
    switch (action) {
      case 'request.assign': case 'request.retry': case 'request.takeover': case 'request.resolve': case 'request.cancel': {
        const req = this.find(this.db.requests, input)
        if (TERMINAL.includes(req.status)) invalid()
        if (action === 'request.assign') req.assigneeId = this.assignee(value)
        else if (action === 'request.takeover') {
          req.assigneeId = this.actorId
          req.status = 'needs_human'
          req.attentionSince ??= this.now()
        } else if (action === 'request.cancel') req.status = 'cancelled'
        else if (action === 'request.resolve') {
          if (!ATTENTION.includes(req.status)) invalid()
          req.status = 'completed'
          req.completedAt = this.now()
        } else {
          if (!ATTENTION.includes(req.status)) invalid()
          if (req.retries >= 3) throw new ApiError('unsafe_retry', 'retry limit')
          // A message the provider took but never confirmed may still arrive: resending could duplicate it.
          if (this.db.messages.some((m) => m.requestId === req.id && m.direction === 'out' && (m.status === 'accepted' || m.status === 'sent')))
            throw new ApiError('unsafe_retry', 'unconfirmed delivery')
          req.retries++
          req.status = 'searching'
        }
        if (!ATTENTION.includes(req.status)) {
          delete req.stuckReason
          delete req.suggestedAction
          delete req.attentionSince
        }
        req.updatedAt = this.now()
        req.version++
        return
      }
      case 'user.block': case 'user.unblock': case 'user.delete': {
        const user = this.find(this.db.users, input)
        if (action === 'user.block') user.status === 'active' ? (user.status = 'blocked') : invalid()
        else if (action === 'user.unblock') user.status === 'blocked' ? (user.status = 'active') : invalid()
        else {
          if (user.status !== 'deletion_requested') invalid()
          Object.assign(user, { status: 'deleted', name: 'محذوف', phone: '', preferences: [] })
        }
        user.version++
        return
      }
      case 'partner.verify': case 'partner.reject': case 'partner.suspend': case 'partner.reinstate': {
        const partner = this.find(this.db.partners, input)
        const [from, to] = ({ 'partner.verify': ['pending', 'verified'], 'partner.reject': ['pending', 'rejected'], 'partner.suspend': ['verified', 'suspended'], 'partner.reinstate': ['suspended', 'verified'] } as const)[action]
        if (partner.status !== from) invalid()
        partner.status = to
        partner.available = false
        partner.suspendReason = to === 'suspended' ? reason : undefined
        partner.version++
        return
      }
      case 'ticket.assign': case 'ticket.resolve': case 'ticket.note': {
        const ticket = this.find(this.db.tickets, input)
        if (ticket.status === 'resolved') invalid()
        if (action === 'ticket.assign') ticket.assigneeId = this.assignee(value)
        if (action === 'ticket.resolve') Object.assign(ticket, { status: 'resolved', resolvedAt: this.now() })
        const text = action === 'ticket.note' ? value?.trim() || invalid('note') : `${action}: ${reason}`
        ticket.log.push({ at: this.now(), by: this.actor.name, text })
        ticket.firstResponseAt ??= this.now()
        if (ticket.status === 'open') ticket.status = 'pending'
        ticket.version++
        return
      }
      case 'staff.setRole': case 'staff.disable': {
        const staff = this.find(this.db.staff, input)
        if (staff.id === this.actorId) invalid('self')
        const owners = this.db.staff.filter((s) => s.role === 'owner' && s.active && !s.invited).length
        if (staff.role === 'owner' && !staff.invited && owners <= 1) invalid('last owner')
        if (action === 'staff.disable') {
          staff.active = false
          this.invites.delete(staff.id)
          this.dropEnrollments(staff.id)
        }
        else staff.role = ROLES.includes(value as Role) ? (value as Role) : invalid('role')
        this.sessions = this.sessions.filter((s) => s.staffId !== staff.id)
        staff.version++
        return
      }
      case 'staff.add': {
        const [name, address, role] = (value ?? '').split('|').map((x) => x.trim())
        const email = address?.toLowerCase() ?? ''
        if (!name || !EMAIL.test(email) || !ROLES.includes(role as Role) || this.db.staff.some((s) => s.email.toLowerCase() === email)) invalid('staff')
        const id = `S-${this.db.staff.length + 1}`
        this.db.staff.push({ id, name: name!, email, role: role as Role, mfaEnrolled: false, invited: true, active: true, lastLoginAt: 0, version: 1 })
        this.invites.set(id, { token: token(), expiresAt: this.now() + INVITE_MS })
        return
      }
      case 'staff.reinvite': {
        const staff = this.db.staff.find((s) => s.id === input.targetId && s.invited && s.active) ?? invalid('not invited')
        // The previous link stops working, including an activation already started with it.
        this.dropEnrollments(staff.id)
        this.invites.set(staff.id, { token: token(), expiresAt: this.now() + INVITE_MS })
        return
      }
      case 'session.revoke': {
        if (!this.sessions.some((s) => s.id === input.targetId)) throw new ApiError('not_found')
        this.sessions = this.sessions.filter((s) => s.id !== input.targetId)
        return
      }
      case 'role.setPermission': {
        const role = input.targetId as Role
        const [permission, state] = (value ?? '').split(':') as [Permission, string]
        if (!ROLES.includes(role) || !PERMISSIONS.includes(permission) || !['on', 'off'].includes(state)) invalid('permission')
        if (role === 'owner') invalid('owner role is fixed')
        if (OWNER_ONLY.includes(permission)) invalid('owner only')
        const rest = this.matrix[role].filter((p) => p !== permission)
        this.matrix[role] = state === 'on' ? [...rest, permission] : rest
        return
      }
      case 'budget.set': {
        const budget = this.budgets.find((b) => b.category === (input.targetId as CostCategory))
        const amount = Number(value)
        if (!budget) throw new ApiError('not_found')
        if (input.expectedVersion !== undefined && budget.version !== input.expectedVersion) throw new ApiError('conflict')
        if (!Number.isFinite(amount) || amount <= 0) invalid('amount')
        budget.monthlyUsd = amount
        budget.version++
        return
      }
    }
  }

  async alerts(): Promise<Alert[]> {
    this.require('dashboard.view')
    const now = this.now()
    const out: Alert[] = []
    const add = (id: string, severity: Alert['severity'], titleAr: string, titleEn: string, link: string) => out.push({ id, severity, titleAr, titleEn, link, at: now })
    const critical = this.db.requests.filter((r) => ATTENTION.includes(r.status) && r.priority === 'critical').length
    if (critical && this.allows('requests.view')) add('critical-requests', 'critical', `${critical} طلب حرج يحتاج تدخلًا`, `${critical} critical requests need action`, '/urgent?priority=critical')
    const failed = this.db.messages.filter((m) => m.status === 'failed' && m.at >= now - DAY).length
    if (failed && this.allows('comms.view')) add('failed-messages', 'warning', `${failed} رسالة فشلت خلال ٢٤ ساعة`, `${failed} messages failed in 24h`, '/comms?status=failed')
    const deletions = this.db.users.filter((u) => u.status === 'deletion_requested').length
    if (deletions && this.allows('privacy.manage')) add('privacy', 'warning', `${deletions} طلب حذف بيانات بانتظار المعالجة`, `${deletions} deletion requests pending`, '/users?status=deletion_requested')
    if (this.allows('finance.view'))
      for (const b of this.budgets) {
        const spent = this.db.costs.filter((c) => c.category === b.category && c.at > now - 30 * DAY).reduce((s, c) => s + c.amountUsd, 0)
        if (spent > b.monthlyUsd) add(`budget-${b.category}`, 'critical', `تجاوزت تكلفة ${COST_NAMES[b.category].ar} الميزانية`, `${COST_NAMES[b.category].en} is over budget`, '/finance')
      }
    return out
  }

  async system(): Promise<SystemStatus> {
    this.require('system.view')
    const now = this.now()
    const open = this.db.requests.filter((r) => !TERMINAL.includes(r.status)).length
    return {
      components: [
        { name: 'WhatsApp Worker', kind: 'server', state: 'ok', detail: 'تجريبي', latencyMs: 180 },
        { name: 'Thread storage', kind: 'database', state: 'unknown', detail: 'لا يوجد مصدر صحة بعد' },
        { name: 'Outbound queue', kind: 'queue', state: 'degraded', detail: 'تجريبي: تأخر في الإرسال', backlog: 12 },
        { name: 'WhatsApp Cloud API', kind: 'integration', state: 'ok', detail: 'تجريبي', latencyMs: 420 },
        { name: 'OpenAI', kind: 'integration', state: 'ok', detail: 'تجريبي', latencyMs: 1900 },
        { name: 'Voice calls', kind: 'integration', state: 'unknown', detail: 'غير مربوطة' },
      ],
      releases: [{ name: 'admin-console', version: '0.1.0-demo', at: now }],
      backups: [{ name: 'Thread storage', state: 'unknown' }],
      flags: [
        { name: 'INTELLIGENCE', enabled: false, note: 'مسار وحدة الذكاء الجديدة (قيمة تجريبية، تُقرأ من الخادم لاحقًا)' },
        { name: 'voice_calls', enabled: false, note: 'غير مربوطة' },
        { name: 'payments', enabled: false, note: 'لا توجد عمليات دفع' },
      ],
      errors: [{ at: now - 3_600_000, code: 'model_timeout', count: 3 }, { at: now - 7_200_000, code: 'whatsapp_rejected', count: open % 9 }],
    }
  }

  async playground(message: string, versions: string[]): Promise<PlaygroundResult[]> {
    this.require('ai.playground')
    const text = message.trim().slice(0, 1000)
    if (!text) throw new ApiError('invalid', 'message')
    // No model is called and nothing is sent: this only demonstrates the comparison screen.
    const intent = /حجز|احجز|book/i.test(text) ? 'booking' : /سعر|كم|price/i.test(text) ? 'quote' : 'request'
    return versions.map((version) => ({
      version, simulated: true, intent: version === 'v1' ? 'request' : intent,
      reply: version === 'v1' ? 'وصلني طلبك، وش المدينة؟' : `فهمت أنه ${intent}. في أي مدينة ومتى تحتاجه؟`,
      flags: ['محاكاة — لم يُستدعَ أي نموذج'],
    }))
  }
}
