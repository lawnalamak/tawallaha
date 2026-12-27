/**
 * The partner API of docs/portals/partner/API_REQUIREMENTS.md, as far as email sign-in, the session,
 * the request list and offers. It is a plain Request -> Response handler with its storage, request
 * record and mail passed in; nothing here is wired to the shared Worker or to any real service.
 *
 * Who is asking comes only from the session cookie. It is checked inside a store transaction before
 * the request record is asked, and again before its answer is shown.
 */
import {
  IDENTITY_HEADER,
  PartnerError,
  dashboard,
  identityKey,
  listQuery,
  listResult,
  normalizePhone,
  partnerRequest,
  requestCommand,
  session as sessionSchema,
  workspace,
  type Employee,
  type PartnerRequest,
  type RequestCommand,
  type Session,
} from '../../shared/contracts/partner'
import { applyCommand } from '../../src/portals/partner/domain/commands'
import { expire } from '../../src/portals/partner/domain/expiry'
import { can } from '../../src/portals/partner/domain/machine'
import { dashboardOf } from '../../src/portals/partner/domain/metrics'
import { allows, commandPermission } from '../../src/portals/partner/domain/permissions'
import { listOf, redact, seesBranch } from '../../src/portals/partner/domain/views'
import { resendCode, startCode, takeCode, type CodeContext, type Mailer } from './email'
import { ApiError, fromRule } from './errors'
import { RECEIPT_MS } from './expiry'
import { randomToken, sha256 } from './secrets'
import { newBusiness, type VerifiedPartner } from './partner-record'
import type { PartnerRef, RequestSource } from './source'
import type { BusinessRecord, Member, PartnerStore, Tx } from './store'

export type PartnerApiOptions = {
  store: PartnerStore
  /** The WhatsApp record of requests and offers. */
  requests: RequestSource
  mailer: Mailer
  /** Origins the portal is served from. Writes from anywhere else are refused. */
  origins: string[]
  /** Keys the stored code hashes. Comes from the host's secret storage, never from the repository. */
  secret: string
  now?: () => number
}

const PREFIX = '/partner/v1'
const COOKIE = 'tw_partner'
const SESSION_MS = 12 * 3_600_000
const BODY_LIMIT = 64 * 1024
/** Longer than a write to the record can take; a hold left by a crash frees itself after it. */
const HOLD_MS = 60_000
/** Offers, and marking a request as seen. */
const COMMANDS = new Set(['view', 'send_offer', 'revise_offer'])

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

const refOf = (who: Who): PartnerRef => ({
  businessId: who.member.businessId,
  whatsapp: who.business.business.contacts.whatsapp,
})

const setCookie = (value: string, seconds: number) =>
  `${COOKIE}=${value}; Path=${PREFIX}; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`
const clearCookie = setCookie('', 0)

function cookieOf(request: Request) {
  const found = (request.headers.get('Cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE + '='))
  const value = found?.slice(COOKIE.length + 1) ?? ''
  return /^[0-9a-f]{64}$/.test(value) ? value : null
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
  const { store, requests, mailer, origins, secret, now = Date.now } = options
  const codes: CodeContext = { store, mailer, now, secret }

  /** Commits what `work` wrote; an ApiError it returns is thrown only afterwards. */
  async function commit<T>(work: (tx: Tx) => Promise<T | ApiError>) {
    const result = await store.transaction(work)
    if (result instanceof ApiError) throw result
    return result
  }

  /** The signed-in member as the store knows them now, or null. A dead session is removed. */
  async function lookup(tx: Tx, request: Request): Promise<Who | null> {
    const token = cookieOf(request)
    if (!token) return null
    const hash = await sha256(token)
    const record = await tx.session(hash)
    if (!record) return null
    const business = await tx.business(record.businessId)
    const me = business?.employees.find((e) => e.id === record.employeeId)
    if (Date.parse(record.expiresAt) <= now() || !business || !me || me.state === 'disabled') {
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
    const old = request && cookieOf(request)
    if (old) await tx.deleteSession(await sha256(old))
    const token = randomToken()
    await tx.putSession(await sha256(token), { ...member, expiresAt: iso(now() + SESSION_MS) })
    return setCookie(token, SESSION_MS / 1000)
  }

  /** Reads the record for a member, and shows the answer only if they are still that member. */
  async function read<T>(request: Request, load: (who: Who) => Promise<T>) {
    const who = await signedIn(request, false, async (_tx, who) => who)
    const value = await load(who)
    await signedIn(request, false, async () => null)
    return value
  }

  async function mine(who: Who) {
    const all = await ask(() => requests.list(refOf(who)))
    if (!Array.isArray(all)) throw unreachable()
    return all.map((r) => checked(r, now())).filter((view) => seesBranch(who.me, view))
  }

  async function one(who: Who, id: string) {
    const found = await ask(() => requests.get(refOf(who), id))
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
      if (!COMMANDS.has(sent.type)) return notAvailable()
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
      const written = await ask(() => requests.apply(refOf(who), id, sent, key))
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
    return commit(async (tx) => {
      const email = await takeCode(codes, tx, String(challengeId), code, '')
      if (email instanceof ApiError) return email
      const member = await tx.emailMember(email)
      const business = member && (await tx.business(member.businessId))
      const person = business?.employees.find((e) => e.id === member!.employeeId)
      if (person?.state === 'disabled') return new ApiError(403, 'member_disabled')
      // No link, or a link left behind by someone since removed: proof of an address opens nothing.
      if (!member || !person) {
        return reply(200, { outcome: 'no_partner', possibleDuplicate: false })
      }
      return reply(200, { outcome: 'signed_in' }, await openSession(tx, member, request))
    })
  }

  async function linkVerify(request: Request) {
    const { challengeId, code } = await bodyOf(request)
    return signedIn(request, true, async (tx, who) => {
      const owner = JSON.stringify(who.member)
      const email = await takeCode(codes, tx, String(challengeId), code, owner)
      if (email instanceof ApiError) return email
      const held = await tx.emailMember(email)
      // Said only after the address was proven, so it reveals nothing to anyone else.
      if (held && JSON.stringify(held) !== owner) return new ApiError(409, 'email_taken')
      await tx.linkEmail(email, who.member)
      return reply(204)
    })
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
      case 'GET /session': {
        const who = await store.transaction((tx) => lookup(tx, request))
        return reply(200, who && sessionSchema.parse(who.session))
      }
      case 'POST /session/end': {
        const token = cookieOf(request)
        if (token) {
          const hash = await sha256(token)
          await store.transaction((tx) => tx.deleteSession(hash))
        }
        return reply(204, undefined, clearCookie)
      }
      case 'POST /auth/email/start': {
        const { email } = await bodyOf(request)
        return reply(200, await startCode(codes, email, async () => ''))
      }
      case 'POST /auth/email/resend': {
        const { challengeId } = await bodyOf(request)
        const challenge = await resendCode(codes, String(challengeId), async (tx, owner) => {
          if (!owner) return true
          const who = await lookup(tx, request)
          return !!who && !matches(request, who, true) && JSON.stringify(who.member) === owner
        })
        return reply(200, challenge)
      }
      case 'POST /auth/email/verify':
        return verify(request)
      case 'POST /auth/email/link': {
        const { email } = await bodyOf(request)
        return reply(
          200,
          await startCode(codes, email, async (tx) => {
            const who = await lookup(tx, request)
            if (!who) throw unauthorized()
            const refused = matches(request, who, true)
            if (refused) throw refused
            return JSON.stringify(who.member)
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
            return workspace.parse(redact({ ...who.business, loginEmail }, who.me))
          }),
        )
      case 'POST /workspace/actions':
        await bodyOf(request)
        return signedIn<Response>(request, true, async () => notAvailable())
      case 'GET /dashboard':
        return reply(200, dashboard.parse(dashboardOf(await read(request, mine), now())))
      case 'GET /requests': {
        const given = Object.fromEntries(url.searchParams)
        const query = listQuery.safeParse({
          ...given,
          limit: Number(given.limit),
          offset: Number(given.offset),
        })
        const views = await read(request, async (who) => {
          if (!query.success) throw new ApiError(422, 'query')
          return mine(who)
        })
        return reply(200, listResult.parse(listOf(views, query.data!, now())))
      }
      case 'GET /requests/:id':
        return reply(200, await read(request, (who) => one(who, matched![1])))
      case 'POST /requests/:id/commands':
        return reply(200, await command(request, matched![1]))
      default:
        // Not "not_found": the portal reads that as "this item is not yours".
        throw new ApiError(404, 'no_route')
    }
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

    /**
     * For the host's existing WhatsApp verification, after it has proven `phone`. `account` is what
     * that verification holds about the partner; with it, a first visit creates the partner's own
     * record. Without it, and with no record, nothing is created. Returns the Set-Cookie value for
     * that browser, or null. No public route calls it.
     */
    async sessionForVerifiedPhone(phone: string, request?: Request, account?: VerifiedPartner) {
      const number = normalizePhone(phone)
      if (!number) return null
      return store.transaction(async (tx) => {
        let business = await tx.businessByWhatsapp(number)
        if (!business && account) {
          business = await newBusiness(number, account)
          await tx.putBusiness(business)
        }
        const owner = business?.employees.find((e) => e.role === 'owner' && e.state === 'active')
        if (!business || !owner) return null
        const member = { businessId: business.business.id, employeeId: owner.id }
        return openSession(tx, member, request)
      })
    },
  }
}
