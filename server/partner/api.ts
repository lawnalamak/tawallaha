/**
 * The partner API of docs/portals/partner/API_REQUIREMENTS.md, as far as email sign-in and
 * registration, the session, the request list and offers. It is a plain Request -> Response handler
 * with its storage, request record, partner registry and mail passed in; nothing here is wired to
 * the shared Worker or to any real service.
 *
 * Who is asking comes only from the session cookie. It is checked inside a store transaction before
 * the request record is asked, and again before its answer is shown.
 */
import {
  CITY_WORDS,
  CODE_MINUTES,
  IDENTITY_HEADER,
  IDENTITY_MINUTES,
  MAX_SENDS_PER_HOUR,
  NAME_WORDS,
  PartnerError,
  SERVICE_WORDS,
  dashboard,
  emailSignup,
  identityKey,
  listQuery,
  listResult,
  normalizePhone,
  partnerRequest,
  requestCommand,
  session as sessionSchema,
  validShortField,
  workspace,
  workspaceAction,
  type Employee,
  type Intake,
  type PartnerRequest,
  type RequestCommand,
  type Session,
  changesOffer,
  countLost,
  leftBy,
  offerMark,
  OFFER_REVISION_PARAM,
  OFFER_SEEN_PARAM,
  readSeen,
} from '../../shared/contracts/partner'
import { answerInvite, listInvites, manageTeam, signedStaff, startJoin } from './team'
import { registryFound, registryPartner } from '../../shared/contracts/partner/registry'
import { dispatch } from './dispatch'
import { applyCommand } from '../../src/portals/partner/domain/commands'
import { expire } from '../../src/portals/partner/domain/expiry'
import { can } from '../../src/portals/partner/domain/machine'
import { dashboardOf } from '../../src/portals/partner/domain/metrics'
import { allows, commandPermission } from '../../src/portals/partner/domain/permissions'
import { listOf, redact, seesBranch } from '../../src/portals/partner/domain/views'
import { resendCode, startCode, takeCode, type CodeContext, type Mailer } from './email'
import { ApiError, fromRule } from './errors'
import { RECEIPT_MS, SEND_WINDOW_MS } from './expiry'
import { connectingIp, countSource, sourceKey } from './limits'
import { hmac, randomToken, sameText, sha256 } from './secrets'
import {
  phoneHandoff,
  phoneStarted,
  PHONE_RETURNS,
  type PhoneReturn,
} from '../../shared/contracts/partner/phone'
import { newBusiness, registeredBusiness, registeredIdOf, type VerifiedPartner } from './partner-record'
import type { PhoneCodes, PhoneProofs } from './phone'
import {
  phoneCodeProof,
  phoneCodeSent,
  type PhoneCodeSent,
  type PhoneCodeVerify,
} from '../../shared/contracts/partner/phone-code'
import type { PartnerRegistry } from './registry'
import type { RequestSource } from './source'
import type { SwitchboardPartner } from '../../shared/contracts/partner/switchboard'
import type { BusinessRecord, Member, PartnerStore, Tx } from './store'

export type PartnerApiOptions = {
  room?: import('./voice-room').VoiceRoom
  store: PartnerStore
  /** The WhatsApp record of requests and offers. */
  requests: RequestSource
  /**
   * Requests linked to a partner by its registry id. There is no switchboard yet: without this a
   * partner who has no number receives nothing, and nobody is asked.
   */
  switchboard?: RequestSource<SwitchboardPartner>
  portalOffers?: boolean
  /** Optional external registry. Portal-only registration requires a proven email. */
  registry?: PartnerRegistry
  mailer: Mailer
  /**
   * Signing in by a number WhatsApp proves. Closed unless the host gives this. `home` is the path
   * of the portal's page, where the browser is sent back to.
   */
  phone?: { proofs: PhoneProofs; home: string }
  /** Origins the portal is served from. Writes from anywhere else are refused. */
  origins: string[]
  /** Keys the stored code hashes. Comes from the host's secret storage, never from the repository. */
  secret: string
  /**
   * The address a request came from, as the platform saw it, for the hourly limits per source.
   * By default Cloudflare's CF-Connecting-IP. It must not be something the caller can write.
   */
  source?: (request: Request) => string | null
  now?: () => number
}

const PREFIX = '/partner/v1'
const COOKIE = 'tw_partner'
/** Ties mail codes, and then a proven address, to one browser. It opens nothing by itself. */
const FLOW_COOKIE = 'tw_partner_flow'
const SESSION_MS = 12 * 3_600_000
const BODY_LIMIT = 64 * 1024
/** How long a browser has to come back from WhatsApp. */
const PHONE_MINUTES = 30
/** The longest life a phone proof may claim for itself. */
const PROOF_MS = 10 * 60_000

/** Safe to send through WhatsApp: it says which browser asked and opens nothing. */
const stateOf = (flowToken: string) => sha256('phone:' + flowToken)
/** Longer than a write to the record can take; a hold left by a crash frees itself after it. */
const HOLD_MS = 60_000
/** What a registration form says about the partner; the same limits for email and phone. */
function checkShortFields({ name, city, service }: { name: string; city: string; service: string }) {
  if (
    !validShortField(name, NAME_WORDS) ||
    !validShortField(city, CITY_WORDS) ||
    !validShortField(service, SERVICE_WORDS)
  )
    throw new ApiError(422, 'short_field')
}
const phoneRegistration = emailSignup.pick({
  type: true,
  name: true,
  city: true,
  service: true,
  consent: true,
})
/** Offers, and marking a request as seen. */
const COMMANDS = ['view', 'send_offer', 'revise_offer']
/** The switchboard also takes an offer back. */
const SWITCHBOARD_COMMANDS = [...COMMANDS, 'withdraw_offer']

const iso = (ms: number) => new Date(ms).toISOString()
const unauthorized = () => new ApiError(401, 'unauthorized')
const notFound = () => new ApiError(404, 'not_found')
const notAvailable = () => new ApiError(422, 'not_available')
const unreachable = () => new ApiError(503, 'unavailable')

/** The record's refusal of a write or a read. Its own sign-in or transport trouble is not one. */
const REFUSALS = new Set(['invalid', 'conflict', 'expired', 'not_found', 'forbidden', 'rate_limited'])

async function ask<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof PartnerError && REFUSALS.has(error.code)) throw error
    throw unreachable()
  }
}

/** Only what the contract allows leaves the server: an unknown field is a fault, not extra data. */
function checked(value: unknown, now: number): PartnerRequest {
  const parsed = partnerRequest.safeParse(value)
  if (!parsed.success) throw unreachable()
  expire(parsed.data, now)
  return parsed.data
}

/**
 * Without the record's count of offer changes. Only the read that asks for it is given it: a screen
 * from before refuses a field it does not know.
 */
const uncounted = ({ offerRevision, ...view }: PartnerRequest): PartnerRequest => view

const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=${PREFIX}; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`
const clearSession = cookie(COOKIE, '', 0)
const flowCookie = (token: string, minutes: number) => cookie(FLOW_COOKIE, token, minutes * 60)

function tokenIn(request: Request, name: string) {
  const found = (request.headers.get('Cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))
  const value = found?.slice(name.length + 1) ?? ''
  return /^[0-9a-f]{64}$/.test(value) ? value : null
}

/** The stored key of this browser's flow cookie, or empty without one. */
async function browserOf(request: Request) {
  const token = tokenIn(request, FLOW_COOKIE)
  return token ? sha256(token) : ''
}

type Who = {
  hash: string
  member: Member
  business: BusinessRecord
  me: Employee
  session: Session
}

function reply(status: number, value?: unknown, cookie?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (value !== undefined) headers.set('Content-Type', 'application/json; charset=utf-8')
  if (cookie) headers.set('Set-Cookie', cookie)
  return new Response(value === undefined ? null : JSON.stringify(value), { status, headers })
}

async function bodyOf(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('Content-Length') ?? 0) > BODY_LIMIT) throw new ApiError(413, 'size')
  const text = await request.text()
  if (text.length > BODY_LIMIT) throw new ApiError(413, 'size')
  if (!text) return {}
  if (!request.headers.get('Content-Type')?.startsWith('application/json'))
    throw new ApiError(415, 'content_type')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ApiError(400, 'json')
  }
  if (!value || typeof value !== 'object') throw new ApiError(400, 'json')
  return value as Record<string, unknown>
}

export function createPartnerApi(options: PartnerApiOptions) {
  const { store, requests, switchboard, registry, mailer, origins, secret, now = Date.now } = options
  const { phone, source = connectingIp } = options
  const teamEnabled = !!options.portalOffers && !!phone?.proofs.code
  const codes: CodeContext = { store, mailer, now, secret }
  const sourceOf = (request: Request) => sourceKey(secret, source(request))

  /** Commits what `work` wrote; an ApiError it returns is thrown only afterwards. */
  async function commit<T>(work: (tx: Tx) => Promise<T | ApiError>) {
    const result = await store.transaction(work)
    if (result instanceof ApiError) throw result
    return result
  }

  /** The signed-in member as the store knows them now, or null. A dead session is removed. */
  async function lookup(tx: Tx, request: Request): Promise<Who | null> {
    const token = tokenIn(request, COOKIE)
    if (!token) return null
    const hash = await sha256(token)
    const record = await tx.session(hash)
    if (!record) return null
    const business = await tx.business(record.businessId)
    const me = business?.employees.find((e) => e.id === record.employeeId)
    if (Date.parse(record.expiresAt) <= now() || !business || !me || me.state !== 'active') {
      await tx.deleteSession(hash)
      return null
    }
    const { businessId, employeeId, expiresAt } = record
    return {
      hash,
      member: { businessId, employeeId },
      business,
      me,
      session: { businessId, employeeId, role: me.role, expiresAt },
    }
  }

  /** The screen says whom it was drawn for. Reads may omit it; writes may not. */
  function matches(request: Request, who: Who, required: boolean) {
    const named = request.headers.get(IDENTITY_HEADER)
    if (!named) return required ? new ApiError(400, 'identity_required') : null
    return named === identityKey(who.session) ? null : new ApiError(409, 'account_changed')
  }

  /** Runs `work` for a signed-in member, in the same transaction as the membership check. */
  function signedIn<T>(
    request: Request,
    write: boolean,
    work: (tx: Tx, who: Who) => Promise<T | ApiError>,
  ) {
    return commit<T>(async (tx) => {
      const who = await lookup(tx, request)
      if (!who) return unauthorized()
      return matches(request, who, write) ?? work(tx, who)
    })
  }

  async function openSession(tx: Tx, member: Member, request?: Request) {
    const browser = request && (await browserOf(request))
    if (teamEnabled && browser) await tx.setJoinProof(browser, null)
    const old = request && tokenIn(request, COOKIE)
    if (old) await tx.deleteSession(await sha256(old))
    const token = randomToken()
    const expiresAt = iso(now() + SESSION_MS)
    await tx.putSession(await sha256(token), { ...member, expiresAt })
    return { cookie: cookie(COOKIE, token, SESSION_MS / 1000), expiresAt }
  }

  /** The member this address signs in, if it still names a person. */
  async function linked(tx: Tx, email: string) {
    const member = await tx.emailMember(email)
    const business = member && (await tx.business(member.businessId))
    const person = business?.employees.find((e) => e.id === member!.employeeId)
    return member && person ? { member, person } : null
  }

  /**
   * Opens the portal's record of a registry partner, making it on first sight. Null when that
   * account has since taken another login address, which this one must not replace.
   */
  async function adopt(tx: Tx, made: BusinessRecord, email: string) {
    const businessId = made.business.id
    const known = await tx.business(businessId)
    const owner = (known ?? made).employees.find((e) => e.role === 'owner' && e.state === 'active')
    if (!owner) return new ApiError(403, 'member_disabled')
    const member = { businessId, employeeId: owner.id }
    const held = await tx.emailOf(member)
    if (held && held !== email) return null
    if (!known) await tx.putBusiness(made)
    else if (!known.registryId) await tx.putBusiness({ ...known, registryId: made.registryId })
    await tx.linkEmail(email, member)
    return member
  }

  /** What the registry knows about a proven address; null when the host gave none to ask. */
  async function findPartner(email: string) {
    if (!registry) return null
    const found = registryFound.safeParse(await ask(() => registry.find(email)))
    if (!found.success || (found.data.partner && found.data.partner.email !== email)) throw unreachable()
    return found.data
  }

  /** Reads the record for a member, and shows the answer only if they are still that member. */
  async function read<T>(request: Request, load: (who: Who) => Promise<T>) {
    const who = await signedIn(request, false, async (_tx, who) => who)
    const value = await load(who)
    await signedIn(request, false, async (_tx, current) => {
      // A branch or role change while loading must not expose a former permission's data.
      if (
        current.me.role !== who.me.role ||
        JSON.stringify(current.me.branchIds) !== JSON.stringify(who.me.branchIds)
      ) return new ApiError(409, 'account_changed')
      return null
    })
    return value
  }

  function bound<Ref>(from: RequestSource<Ref>, partner: Ref, commands: string[]) {
    return {
      commands,
      list: () => from.list(partner),
      get: (id: string) => from.get(partner, id),
      apply: (id: string, sent: RequestCommand, key: string, counted?: number) =>
        from.apply(partner, id, sent, key, counted),
    }
  }

  /** The switchboard's refusals stand; anything else is named as not reaching it. */
  const reached = <T>(call: Promise<T>) =>
    call.catch((error) => {
      if (error instanceof PartnerError && REFUSALS.has(error.code)) throw error
      throw new ApiError(503, 'switchboard_unavailable')
    })

  function viaSwitchboard(from: RequestSource<SwitchboardPartner>, partner: SwitchboardPartner) {
    const plain = bound(from, partner, SWITCHBOARD_COMMANDS)
    return {
      commands: plain.commands,
      list: () => reached(plain.list()),
      get: (id: string) => reached(plain.get(id)),
      apply: (id: string, sent: RequestCommand, key: string, counted?: number) =>
        reached(plain.apply(id, sent, key, counted)),
    }
  }

  /**
   * Where this partner's requests come from, decided by what is proven about it: the registry's id
   * goes to the switchboard, a number to the WhatsApp record. Null when from nowhere, and then
   * nobody is asked.
   */
  function channel(who: Who) {
    const { registryId, business } = who.business
    if (options.portalOffers)
      return bound(
        requests,
        {
          businessId: who.member.businessId,
          whatsapp: business.contacts.whatsapp,
          actor: { id: who.me.id, role: who.me.role },
        },
        [...COMMANDS, 'withdraw_offer', 'decline'],
      )
    if (registryId) return switchboard ? viaSwitchboard(switchboard, { partnerId: registryId }) : null
    const { whatsapp } = business.contacts
    return whatsapp ? bound(requests, { businessId: who.member.businessId, whatsapp }, COMMANDS) : null
  }

  /** This member's requests, and why there can be none when that is the case. */
  async function mine(who: Who): Promise<{ views: PartnerRequest[]; intake?: Intake }> {
    const from = channel(who)
    if (!from) return { views: [], intake: 'off' }
    let all: PartnerRequest[]
    try {
      all = await ask(() => from.list())
    } catch (error) {
      // Only the switchboard says this about a list: the partner is not turned on there.
      if (who.business.registryId && error instanceof PartnerError && error.code === 'forbidden')
        return { views: [], intake: 'inactive' }
      throw error
    }
    if (!Array.isArray(all)) throw unreachable()
    const views = all.map((r) => uncounted(checked(r, now()))).filter((view) => seesBranch(who.me, view))
    return { views }
  }

  async function one(who: Who, id: string) {
    const from = channel(who)
    if (!from) throw notFound()
    const found = await ask(() => from.get(id))
    const view = found && checked(found, now())
    // Same answer for "does not exist", "another partner's" and "another branch's".
    if (!view || view.id !== id || !seesBranch(who.me, view)) throw notFound()
    return view
  }

  /** The portal's own rules, tried on a copy. The record applies them again when it writes. */
  function allowed(view: PartnerRequest, sent: RequestCommand) {
    if (!can(view, sent.type)) throw new ApiError(view.state === 'expired' ? 410 : 409, 'state')
    applyCommand(structuredClone(view), sent, now())
  }

  async function command(request: Request, id: string) {
    const body = await bodyOf(request)
    const key = request.headers.get('Idempotency-Key') ?? ''
    let receipt = ''
    let print = ''
    let target = ''
    const reused = () => new ApiError(409, 'key_reused')

    // 1. Who is asking, and is this write new, finished or unsettled? Claim the request.
    const claim = await signedIn(request, true, async (tx, who) => {
      if (!key || key.length > 200) return new ApiError(400, 'key_required')
      const parsed = requestCommand.safeParse(body)
      if (!parsed.success) return new ApiError(422, 'invalid')
      const sent = parsed.data
      if (!(channel(who)?.commands ?? COMMANDS).includes(sent.type)) return notAvailable()
      if (!allows(who.me.role, commandPermission(sent.type))) return new ApiError(403, 'forbidden')
      receipt = `${who.member.businessId}:${key}`
      print = JSON.stringify([id, sent])
      target = `${who.member.businessId}:${id}`
      const known = await tx.receipt(receipt)
      if (known && known.print !== print) return reused()
      if (known?.done) return { who, sent, known }
      const held = await tx.hold(target)
      if (held && held.key !== key && Date.parse(held.expiresAt) > now())
        return new ApiError(409, 'in_progress')
      await tx.putHold(target, { key, expiresAt: iso(now() + HOLD_MS) })
      return { who, sent, known }
    })
    const { who, sent, known } = claim
    // A finished write is answered from the record, whatever its deadline says by now.
    if (known?.done) return one(who, id)

    const release = (tx: Tx) => tx.deleteHold(target)
    let passed = false
    try {
      const view = await one(who, id)
      // The offer on the sender's screen must still be the one on the record. A resend may find its
      // own work there instead; anything else is not written over, and nothing reaches the source.
      const given = new URL(request.url).searchParams.get(OFFER_SEEN_PARAM)
      const seen = given !== null && changesOffer(sent.type) ? readSeen(given) : null
      if (seen && !(known && leftBy(view.offers, sent))) {
        if (seen.mark !== offerMark(view.offers)) throw new ApiError(409, 'offer_changed')
        // TA-21: the record gave the sender a count and gives none now. Nothing is written blind.
        if (countLost(given!, view)) throw new ApiError(409, 'offer_unverified')
      }
      // A write that may already have landed goes to the record again under the same key.
      if (!known) {
        if (sent.type === 'view' && view.state !== 'new') {
          await store.transaction(release)
          return view
        }
        allowed(view, sent)
      }
      await commit(async (tx) => {
        const current = await tx.receipt(receipt)
        if (current && current.print !== print) return reused()
        await tx.putReceipt(receipt, { print, done: false, expiresAt: iso(now() + RECEIPT_MS) })
        return null
      })
      passed = true
      // `one` above answered, so there is a source.
      // The record compares the sender's count as it writes, so nothing slips in after the read.
      const written = await ask(() => channel(who)!.apply(id, sent, key, seen?.revision))
      await store.transaction(async (tx) => {
        await tx.putReceipt(receipt, { print, done: true, expiresAt: iso(now() + RECEIPT_MS) })
        await release(tx)
      })
      return checked(written, now())
    } catch (error) {
      // A refusal settles it. After a lost answer the unfinished receipt stays for the resend.
      const refused = error instanceof PartnerError
      await store.transaction(async (tx) => {
        await release(tx)
        if (passed && refused) await tx.deleteReceipt(receipt)
      })
      throw error
    }
  }

  async function verify(request: Request) {
    const { challengeId, code } = await bodyOf(request)
    const id = String(challengeId)
    const by = { owner: '', browser: await browserOf(request) }

    const from = await sourceOf(request)

    // The code is kept until the registry, if it has to be asked, has answered.
    const proven = await commit(async (tx) => {
      await countSource(tx, 'tries', from, now())
      const email = await takeCode(codes, tx, id, code, by, { keep: true })
      if (email instanceof ApiError) return email
      const at = await linked(tx, email)
      const record = at && (await tx.business(at.member.businessId))
      // An account made by email before ids were kept is asked about once more.
      const unnamed = !!record && !record.business.contacts.whatsapp && !record.registryId
      return { email, known: !!at, unnamed }
    })
    // Someone already known signs in whether or not the registry answers this extra question.
    const found = !proven.known
      ? await findPartner(proven.email)
      : proven.unnamed
        ? await findPartner(proven.email).catch(() => null)
        : null
    const made = found?.partner ? await registeredBusiness(found.partner) : null
    const token = randomToken()
    const fresh = await sha256(token)

    return commit(async (tx) => {
      const email = await takeCode(codes, tx, id, code, by)
      if (email instanceof ApiError) return email
      const at = await linked(tx, email)
      if (at && at.person.state !== 'active') return new ApiError(403, 'member_disabled')
      if (at?.person.role === 'owner' && made?.business.id === at.member.businessId)
        await adopt(tx, made, email)
      const member = at?.member ?? (made && (await adopt(tx, made, email)))
      if (member instanceof ApiError) return member
      if (member) {
        const { cookie: session } = await openSession(tx, member, request)
        return reply(200, { outcome: 'signed_in' }, session)
      }
      // Proof of an address opens nothing: it may only be used to register, and only for a while.
      await tx.putIdentity(fresh, {
        email,
        challengeId: id,
        expiresAt: iso(now() + IDENTITY_MINUTES * 60_000),
      })
      return reply(200, { outcome: 'no_partner' }, flowCookie(token, IDENTITY_MINUTES))
    })
  }

  /** Registers the proven address with the partner registry and opens what it answers with. */
  async function register(request: Request) {
    const body = await bodyOf(request)
    const key = request.headers.get('Idempotency-Key') ?? ''
    const browser = await browserOf(request)
    const stale = () => new ApiError(401, 'identity_expired')
    const taken = () => new ApiError(409, 'already_registered')

    const proof = async (tx: Tx) => {
      const identity = browser ? await tx.identity(browser) : undefined
      const current =
        identity && Date.parse(identity.expiresAt) > now() && identity.challengeId === body.challengeId
      return current ? identity : null
    }
    const identity = await store.transaction(proof)
    if (!identity) throw stale()
    if (!key || key.length > 200) throw new ApiError(400, 'key_required')
    const parsed = emailSignup.safeParse(body)
    if (!parsed.success) throw new ApiError(422, 'invalid')
    const { type, name, city, service, consent } = parsed.data
    checkShortFields(parsed.data)
    const print = JSON.stringify([key, type, name, city, service])
    const { email } = identity

    let made: BusinessRecord | null = null
    if (!identity.done) {
      if (!registry && !options.portalOffers) throw unreachable()
      // Never infer an existing phone account from a self-declared contact address.
      const answered = registry
        ? await ask(() => registry.register({ key, email, type, name, city, service, consent }))
        : { id: 'p_' + crypto.randomUUID(), email, type, name, city, service }
      const partner = registryPartner.safeParse(answered)
      if (!partner.success || partner.data.email !== email) throw unreachable()
      made = await registeredBusiness(partner.data)
    }

    return commit(async (tx) => {
      const current = await proof(tx)
      if (!current) return stale()
      if (current.done && current.done.print !== print) return taken()
      let member = current.done?.member
      if (!member) {
        if (!made) return stale()
        const at = await linked(tx, email)
        if (at && at.member.businessId !== made.business.id) return taken()
        const adopted = await adopt(tx, made, email)
        if (adopted instanceof ApiError) return adopted
        if (!adopted) return taken()
        member = adopted
        await tx.putIdentity(browser, { ...current, done: { print, member } })
      }
      const business = await tx.business(member.businessId)
      const me = business?.employees.find((e) => e.id === member.employeeId)
      if (!me || me.state !== 'active') return new ApiError(403, 'member_disabled')
      const { cookie: session, expiresAt } = await openSession(tx, member, request)
      return reply(200, sessionSchema.parse({ ...member, role: me.role, expiresAt }), session)
    })
  }

  async function linkVerify(request: Request) {
    const { challengeId, code } = await bodyOf(request)
    const id = String(challengeId)
    const by = (who: Who) => ({ owner: JSON.stringify(who.member), browser: '' })

    const from = await sourceOf(request)

    const proven = await signedIn(request, true, async (tx, who) => {
      await countSource(tx, 'tries', from, now())
      const email = await takeCode(codes, tx, id, code, by(who), { keep: true })
      if (email instanceof ApiError) return email
      return { email, held: !!(await tx.emailMember(email)) }
    })
    // Another partner may have registered with this address without the portal holding the link.
    const found = proven.held ? null : await findPartner(proven.email)
    const theirs = found?.partner ? await registeredIdOf(found.partner.id) : null

    return signedIn(request, true, async (tx, who) => {
      const { owner } = by(who)
      const email = await takeCode(codes, tx, id, code, by(who))
      if (email instanceof ApiError) return email
      const held = await tx.emailMember(email)
      // Said only after the address was proven, so it reveals nothing to anyone else.
      if (
        (held && JSON.stringify(held) !== owner) ||
        (theirs && (theirs !== who.member.businessId || who.me.role !== 'owner'))
      )
        return new ApiError(409, 'email_taken')
      await tx.linkEmail(email, who.member)
      return reply(204)
    })
  }

  /** The browser asks WhatsApp for a way to prove `phone` to itself. */
  async function phoneStart(request: Request, proofs: PhoneProofs) {
    const body = await bodyOf(request)
    const number = normalizePhone(String(body.phone ?? ''))
    if (!number) throw new ApiError(422, 'phone')
    const token = tokenIn(request, FLOW_COOKIE) ?? randomToken()
    const state = await stateOf(token)
    const from = await sourceOf(request)
    if (teamEnabled) {
      const browser = await sha256(token)
      await store.transaction((tx) => tx.setJoinProof(browser, null))
    }
    const started = phoneStarted.safeParse(
      await ask(() => proofs.start({ state, phone: number, source: from })),
    )
    if (!started.success) throw unreachable()
    return reply(200, started.data, flowCookie(token, PHONE_MINUTES))
  }

  /**
   * Where the link WhatsApp sent lands. It is a navigation, so every outcome is a redirect to the
   * portal. The state comes from this browser's own cookie, never from the address.
   */
  async function phoneReturn(request: Request, { proofs, home }: NonNullable<typeof phone>) {
    const back = (reason?: PhoneReturn, session?: string) => {
      const headers = new Headers({
        Location: reason ? `${home}#/login?phone=${reason}` : home,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      })
      if (session) headers.set('Set-Cookie', session)
      return new Response(null, { status: 303, headers })
    }
    const proof = new URL(request.url).searchParams.get('proof') ?? ''
    if (!/^[0-9a-f]{64}$/.test(proof)) return back('invalid')
    // A link preview has no cookie: WhatsApp is not asked, so nothing is spent.
    const flow = tokenIn(request, FLOW_COOKIE)
    if (!flow) return back('other_browser')
    try {
      const state = await stateOf(flow)
      const handoff = await ask(() => proofs.claim({ state, proof }))
      return back(undefined, await sessionForPhoneProof(request, handoff))
    } catch (error) {
      const said =
        error instanceof ApiError ? error.error : error instanceof PartnerError ? error.message : ''
      return back(PHONE_RETURNS.find((reason) => reason === said) ?? 'unavailable')
    }
  }

  /**
   * Asks the WhatsApp side to send a code to `phone`, because the person asked for it. The answer
   * says it went only when that side says so: a refusal means nothing was sent, and anything else
   * is told as unknown.
   */
  async function codeSend(request: Request, codes: PhoneCodes) {
    const body = await bodyOf(request)
    const number = normalizePhone(String(body.phone ?? ''))
    if (!number) throw new ApiError(422, 'phone')
    if (body.consent !== true) throw new ApiError(422, 'consent_required')
    const challengeId = typeof body.challengeId === 'string' ? body.challengeId : undefined
    const token = tokenIn(request, FLOW_COOKIE) ?? randomToken()
    const state = await stateOf(token)
    const from = await sourceOf(request)
    // The number's own hourly allowance, whoever asks, kept under a keyed hash of it.
    const allowance = 'whatsapp:' + (await hmac(secret, 'whatsapp:' + number))
    const at = now()
    const browser = await sha256(token)
    await store.transaction(async (tx) => {
      await countSource(tx, 'sends', from, at)
      if (teamEnabled) await tx.setJoinProof(browser, null)
      const recent = (await tx.sends(allowance)).filter((t) => t > at - SEND_WINDOW_MS)
      if (recent.length >= MAX_SENDS_PER_HOUR) throw new ApiError(429, 'send_limit')
      await tx.putSends(allowance, [...recent, at])
    })
    const kept = flowCookie(token, PHONE_MINUTES)

    let sent: PhoneCodeSent
    try {
      sent = phoneCodeSent.parse(
        await codes.send({
          state,
          phone: number,
          source: from,
          consent: true,
          ...(challengeId ? { challengeId } : {}),
        }),
      )
    } catch (error) {
      if (!(error instanceof PartnerError)) return reply(503, { error: 'send_unconfirmed' }, kept)
      // Nothing went, so it does not count against the number.
      await store.transaction(async (tx) => {
        const times = await tx.sends(allowance)
        const mine = times.indexOf(at)
        if (mine >= 0) await tx.putSends(allowance, [...times.slice(0, mine), ...times.slice(mine + 1)])
      })
      throw error
    }
    const { expiresAt, resendAt } = sent
    const secondsUntil = (moment: number) => Math.max(0, Math.ceil((moment - now()) / 1000))
    return reply(
      200,
      {
        challengeId: sent.challengeId,
        // Seconds from now, so a wrong device clock cannot make a fresh code look dead.
        expiresIn: secondsUntil(expiresAt),
        resendIn: secondsUntil(resendAt),
        from: sent.from,
      },
      kept,
    )
  }

  /**
   * The code typed on the same page. A right one is a proof of the number like a claimed link, and
   * passes through the same checks: this browser, once, and no account merged into another.
   */
  async function codeVerify(request: Request, codes: PhoneCodes) {
    const body = await bodyOf(request)
    const flow = tokenIn(request, FLOW_COOKIE)
    if (!flow) throw new ApiError(403, 'other_browser')
    const { challengeId, code } = body
    if (typeof challengeId !== 'string' || !/^[\w-]{16,128}$/.test(challengeId))
      throw new ApiError(410, 'code_expired')
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new ApiError(422, 'code_format')
    // Checked before the code is spent, so a form to correct costs no new message.
    let register: PhoneCodeVerify['register']
    if (body.register !== undefined) {
      const form = phoneRegistration.safeParse(body.register)
      if (!form.success) throw new ApiError(422, 'invalid')
      checkShortFields(form.data)
      const { type, name, city, service } = form.data
      register = { type, name, city, service }
    }
    const from = await sourceOf(request)
    await store.transaction((tx) => countSource(tx, 'tries', from, now()))

    const state = await stateOf(flow)
    const answered = phoneCodeProof.safeParse(
      await ask(() => codes.verify({ state, challengeId, code, ...(register ? { register } : {}) })),
    )
    if (!answered.success || (register && !answered.data.account)) throw unreachable()
    const { existing, ...handoff } = answered.data
    // The account is named with its cookie: by the time the page asks, another tab may have
    // signed in as someone else.
    const opened = await openByProof(request, handoff, teamEnabled && !register && !existing)
    if (!opened.member) return reply(404, { error: 'no_partner' }, opened.cookie)
    return reply(200, { existing, account: opened.member }, opened.cookie)
  }

  async function route(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith(PREFIX + '/')) throw new ApiError(404, 'no_route')
    const path = url.pathname.slice(PREFIX.length)
    const method = request.method
    if (method !== 'GET' && !origins.includes(request.headers.get('Origin') ?? ''))
      throw new ApiError(403, 'origin')
    const matched = /^\/requests\/([\w-]{1,80})(\/commands)?$/.exec(path)

    switch (`${method} ${matched ? '/requests/:id' + (matched[2] ?? '') : path}`) {
      case 'POST /voice': {
        const input = await bodyOf(request)
        const room = options.room
        if (!room) throw new ApiError(404, 'no_route')
        const member = await signedIn(request, true, async (_tx, who) => {
          if (who.me.role !== 'owner' || who.business.dataDeletionRequestedAt) return new ApiError(403, 'forbidden')
          return { businessId: who.member.businessId, seat: who.hash }
        })
        if (typeof input.tab !== 'string' || !/^[a-f0-9-]{36}$/.test(input.tab))
          throw new ApiError(422, 'invalid')
        const key = await hmac(secret, 'admin-partner-v1:' + member.businessId)
        const id = 'pt_' + key.slice(0,20).replace(/[0-9]/g, n => String.fromCharCode(103 + Number(n)))
        return reply(200, room.partner(id, member.seat + ':' + input.tab, input))
      }
      case 'GET /session': {
        const who = await store.transaction((tx) => lookup(tx, request))
        return reply(200, who && sessionSchema.parse(who.session))
      }
      case 'POST /session/end': {
        const token = tokenIn(request, COOKIE)
        const hash = token && (await sha256(token))
        const browser = await browserOf(request)
        await store.transaction(async (tx) => {
          if (hash) await tx.deleteSession(hash)
          if (browser) {
            await tx.deleteIdentity(browser)
            await tx.setJoinProof(browser, null)
          }
        })
        return reply(204, undefined, clearSession)
      }
      // Outside auth/: the host limits those by the readiness of mail, which this does not use.
      case 'GET /phone/availability':
        return reply(200, { enabled: !!phone, ...(phone?.proofs.code ? { code: true } : {}) })
      case 'GET /team/join':
      case 'POST /team/join': {
        if (!teamEnabled) throw new ApiError(404, 'no_route')
        const browser = await browserOf(request)
        const body = method === 'POST' ? await bodyOf(request) : null
        const key = request.headers.get('Idempotency-Key')
        return store.transaction(async (tx) => {
          const signed = !!(await lookup(tx, request))
          if (!body) {
            if (signed) throw new ApiError(409, 'account_changed')
            return reply(200, await listInvites(tx, browser, now()))
          }
          const member = await answerInvite(tx, browser, signed, body, key, now())
          return reply(204, undefined, member ? (await openSession(tx, member, request)).cookie : undefined)
        })
      }
      case 'POST /phone/start':
        if (!phone) throw new ApiError(404, 'no_route')
        return phoneStart(request, phone.proofs)
      case 'POST /phone/code':
        if (!phone?.proofs.code) throw new ApiError(404, 'no_route')
        return codeSend(request, phone.proofs.code)
      case 'POST /phone/code/status': {
        const flow = tokenIn(request, FLOW_COOKIE)
        if (!flow || !phone?.proofs.code?.status) return reply(200, { status: 'pending' })
        const body = await bodyOf(request)
        const number = normalizePhone(String(body.phone ?? ''))
        const { challengeId } = body
        if (!number || typeof challengeId !== 'string' || !/^[\w-]{16,128}$/.test(challengeId))
          throw new ApiError(422, 'invalid')
        const result = await phone.proofs.code.status({
          state: await stateOf(flow), phone: number, challengeId,
        })
        return reply(200, result.status === 'failed' && result.reason === 'service'
          ? { status: 'failed', reason: 'service' }
          : { status: result.status })
      }
      case 'POST /phone/code/verify':
        if (!phone?.proofs.code) throw new ApiError(404, 'no_route')
        return codeVerify(request, phone.proofs.code)
      case 'GET /phone/return':
        if (!phone) throw new ApiError(404, 'no_route')
        return phoneReturn(request, phone)
      case 'POST /auth/email/start': {
        const { email } = await bodyOf(request)
        const token = tokenIn(request, FLOW_COOKIE) ?? randomToken()
        const browser = await sha256(token)
        const from = await sourceOf(request)
        const challenge = await startCode(codes, email, from, async (tx) => {
          // Starting again withdraws any pending proof this browser held.
          await tx.deleteIdentity(browser)
          await tx.setJoinProof(browser, null)
          return { owner: '', browser }
        })
        return reply(200, challenge, flowCookie(token, CODE_MINUTES))
      }
      case 'POST /auth/email/resend': {
        const { challengeId } = await bodyOf(request)
        const token = tokenIn(request, FLOW_COOKIE)
        const browser = await browserOf(request)
        let signingIn = false
        const from = await sourceOf(request)
        const challenge = await resendCode(codes, String(challengeId), from, async (tx, held) => {
          if (!held.owner) return (signingIn = held.browser === browser)
          const who = await lookup(tx, request)
          return !!who && !matches(request, who, true) && JSON.stringify(who.member) === held.owner
        })
        const renewed = signingIn && token ? flowCookie(token, CODE_MINUTES) : undefined
        return reply(200, challenge, renewed)
      }
      case 'POST /auth/email/verify':
        return verify(request)
      case 'POST /auth/email/register':
        return register(request)
      case 'POST /auth/email/link': {
        const { email } = await bodyOf(request)
        return reply(
          200,
          await startCode(codes, email, await sourceOf(request), async (tx) => {
            const who = await lookup(tx, request)
            if (!who) throw unauthorized()
            const refused = matches(request, who, true)
            if (refused) throw refused
            return { owner: JSON.stringify(who.member), browser: '' }
          }),
        )
      }
      case 'POST /auth/email/link/verify':
        return linkVerify(request)
      case 'GET /workspace':
        return reply(
          200,
          await signedIn(request, false, async (tx, who) => {
            const loginEmail = await tx.emailOf(who.member)
            const { registryId, ...shown } = who.business
            const direct = registryId && switchboard && !options.portalOffers ? { directRequests: true } : {}
            return workspace.parse(redact({ ...shown, ...direct, loginEmail }, who.me))
          }),
        )
      case 'POST /workspace/actions': {
        const parsed = workspaceAction.safeParse(await bodyOf(request))
        return signedIn<Response>(request, true, async (tx, who) => {
          if (!options.portalOffers || !parsed.success) return notAvailable()
          const action = parsed.data
          if (!allows(who.me.role, 'business.write')) return new ApiError(403, 'forbidden')
          const b = who.business.business
          if (action.type === 'accept_opportunities') {
            if (!b.consentAt) {
              b.consentAt = iso(now())
              b.receiving = true
            }
          } else if (action.type === 'set_receiving') {
            if (!b.consentAt) return new ApiError(409, 'consent_required')
            b.receiving = action.receiving
            b.pausedReason = action.receiving ? '' : action.reason
          } else if (action.type === 'save_employee' || action.type === 'remove_employee') {
            if (!teamEnabled) return notAvailable()
            await manageTeam(tx, who.business, who.me, action, request.headers.get('Idempotency-Key'), now())
          } else return notAvailable()
          await tx.putBusiness(who.business)
          const { registryId: _registryId, ...shown } = who.business
          return reply(
            200,
            workspace.parse(
              redact({ ...shown, loginEmail: await tx.emailOf(who.member) }, who.me),
            ),
          )
        })
      }
      case 'GET /dispatch':
      case 'POST /dispatch/actions': {
        if (!options.portalOffers) throw new ApiError(404, 'no_route')
        const write =
          method === 'POST'
            ? { key: request.headers.get('Idempotency-Key') ?? '', body: await bodyOf(request) }
            : undefined
        const snapshot = await signedIn(request, true, (tx, who) =>
          dispatch(tx, who, now(), !!phone?.proofs.code, write),
        )
        return reply(200, snapshot)
      }
      case 'GET /dashboard': {
        const { views, intake } = await read(request, mine)
        return reply(200, dashboard.parse({ ...dashboardOf(views, now()), intake }))
      }
      case 'GET /requests': {
        const given = Object.fromEntries(url.searchParams)
        const query = listQuery.safeParse({
          ...given,
          limit: Number(given.limit),
          offset: Number(given.offset),
        })
        const { views, intake } = await read(request, async (who) => {
          if (!query.success) throw new ApiError(422, 'query')
          return mine(who)
        })
        return reply(200, listResult.parse({ ...listOf(views, query.data!, now()), intake }))
      }
      case 'GET /requests/:id': {
        const view = await read(request, (who) => one(who, matched![1]))
        return reply(200, url.searchParams.has(OFFER_REVISION_PARAM) ? view : uncounted(view))
      }
      case 'POST /requests/:id/commands':
        return reply(200, uncounted(await command(request, matched![1])))
      default:
        // Not "not_found": the portal reads that as "this item is not yours".
        throw new ApiError(404, 'no_route')
    }
  }

  /** The session cookie for the partner holding `number`, making its record from `account`. */
  async function openByPhone(
    tx: Tx,
    number: string,
    account: VerifiedPartner | undefined,
    request: Request | undefined,
  ) {
    let business = await tx.businessByWhatsapp(number)
    if (!business && teamEnabled) {
      const staff = await signedStaff(tx, number)
      if (staff) return { cookie: (await openSession(tx, staff, request)).cookie, member: staff }
    }
    if (!business && account) {
      business = await newBusiness(number, account)
      await tx.putBusiness(business)
    }
    const owner = business?.employees.find((e) => e.role === 'owner' && e.state === 'active')
    if (!business || !owner) return null
    const member = { businessId: business.business.id, employeeId: owner.id }
    return { cookie: (await openSession(tx, member, request)).cookie, member }
  }

  /**
   * After WhatsApp has proven a number. `request` is the signing-in browser's own, with its
   * cookies: a proof opens one session, once, in the browser that `phone/start` answered. Returns
   * the Set-Cookie value. Reached by phone/return and by the internal door of durable-object.ts.
   */
  async function sessionForPhoneProof(request: Request, handoff: unknown) {
    return (await openByProof(request, handoff)).cookie
  }

  /** The same, with the member it signed in. */
  async function openByProof(request: Request, handoff: unknown, mayJoin = false) {
    const parsed = phoneHandoff.safeParse(handoff)
    const number = parsed.success ? normalizePhone(parsed.data.phone) : null
    if (!parsed.success || !number) throw new ApiError(422, 'invalid')
    const { account, proof } = parsed.data
    if (proof.expiresAt <= now() || proof.expiresAt > now() + PROOF_MS)
      throw new ApiError(410, 'proof_expired')
    const flow = tokenIn(request, FLOW_COOKIE)
    if (!flow || !sameText(await stateOf(flow), proof.state)) throw new ApiError(403, 'other_browser')
    const used = await sha256('proof:' + proof.id)

    return commit(async (tx) => {
      if (await tx.proof(used)) return new ApiError(409, 'proof_used')
      const session = await openByPhone(tx, number, account, request)
      if (!session) {
        // Only a successful code challenge may leave a short-lived join grant. Rotate the
        // browser cookie, so a flow token held before verification grants no access.
        if (mayJoin && !(await lookup(tx, request))) {
          const token = await startJoin(tx, number, proof.expiresAt, now())
          if (token) {
            await tx.putProof(used, { expiresAt: iso(proof.expiresAt) })
            return { cookie: flowCookie(token, PHONE_MINUTES), member: null }
          }
        }
        return new ApiError(404, 'no_partner')
      }
      await tx.putProof(used, { expiresAt: iso(proof.expiresAt) })
      return session
    })
  }

  return {
    async handle(request: Request) {
      try {
        return await route(request)
      } catch (error) {
        const known =
          error instanceof ApiError ? error : error instanceof PartnerError ? fromRule(error) : null
        // An unexpected failure says nothing about its cause to the caller.
        if (!known) return reply(500, { error: 'internal' })
        return reply(known.status, { error: known.error })
      }
    },

    sessionForPhoneProof,

    /**
     * The same session with no proof to check: for local tests, which have no WhatsApp to prove a
     * number. A host uses the door in durable-object.ts, which requires the proof.
     */
    async sessionForVerifiedPhone(phone: string, request?: Request, account?: VerifiedPartner) {
      const number = normalizePhone(phone)
      if (!number) return null
      return store.transaction(async (tx) => {
        const opened = await openByPhone(tx, number, account, request)
        return opened?.cookie ?? null
      })
    },
  }
}
