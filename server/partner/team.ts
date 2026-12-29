/**
 * Staff access is separate from the business's verified contact. The number index locates a
 * seat, never grants it: the business record is checked again in the same store transaction.
 */
import { normalizePhone, type Employee, type WorkspaceAction } from '../../shared/contracts/partner'
import { joinAction, teamInvite } from '../../shared/contracts/partner/dispatch'
import { ApiError } from './errors'
import { RECEIPT_MS } from './expiry'
import { randomToken, sha256 } from './secrets'
import type { BusinessRecord, JoinProof, Member, StaffInvite, Tx } from './store'

const INVITE_MS = 7 * 24 * 60 * 60_000
const MAX_PENDING = 20
type TeamAction = Extract<WorkspaceAction, { type: 'save_employee' | 'remove_employee' }>
const iso = (time: number) => new Date(time).toISOString()
const conflict = () => new ApiError(409, 'conflict')
const forbidden = () => new ApiError(403, 'forbidden')
const invalid = () => new ApiError(422, 'invalid')

/** A retry can acknowledge a write but can never mint a second session. */
async function writeOnce<T>(
  tx: Tx,
  scope: string,
  key: string | null,
  body: object,
  now: number,
  write: () => Promise<T>,
) {
  if (!key || key.length > 200) throw new ApiError(400, 'key_required')
  const receipt = 'team:' + (await sha256(JSON.stringify([scope, key])))
  // The write can include a phone number. Keep only the fingerprint in the receipt.
  const print = await sha256(JSON.stringify(body))
  const known = await tx.receipt(receipt)
  if (known && Date.parse(known.expiresAt) > now) {
    if (known.print !== print) throw new ApiError(409, 'key_reused')
    return
  }
  const result = await write()
  await tx.putReceipt(receipt, { print, done: true, expiresAt: iso(now + RECEIPT_MS) })
  return result
}

function hasBranches(record: BusinessRecord, employee: Employee) {
  const ids = employee.branchIds
  return new Set(ids).size === ids.length && ids.every((id) => record.branches.some((b) => b.id === id))
}

const sameSeat = (a: Member, b: Member) => a.businessId === b.businessId && a.employeeId === b.employeeId

async function pending(tx: Tx, phone: string, now: number) {
  return (await tx.staffInvites(phone)).filter((invite) => Date.parse(invite.expiresAt) > now)
}

/** Removing or disabling a person also withdraws invitations and any linked sign-in address. */
async function revoke(tx: Tx, member: Member, phone: string, now: number) {
  const active = await tx.staffMember(phone)
  if (active && sameSeat(active, member)) await tx.setStaffMember(phone, null)
  const remaining = (await pending(tx, phone, now)).filter((invite) => !sameSeat(invite, member))
  await tx.putStaffInvites(phone, remaining)
  await tx.unlinkEmail(member)
}

/** Called only inside the signed-in owner's transaction. The caller stores the changed business. */
export async function manageTeam(
  tx: Tx,
  record: BusinessRecord,
  actor: Employee,
  action: TeamAction,
  key: string | null,
  now: number,
) {
  if (actor.role !== 'owner' || actor.state !== 'active' || record.dataDeletionRequestedAt)
    throw forbidden()
  const businessId = record.business.id
  const scope = JSON.stringify([businessId, actor.id])
  await writeOnce(tx, scope, key, action, now, async () => {
    const id = action.type === 'remove_employee' ? action.id : action.employee.id
    const previous = record.employees.find((e) => e.id === id)
    const member = { businessId, employeeId: id }
    if (action.type === 'remove_employee') {
      if (!previous) throw new ApiError(404, 'not_found')
      if (previous.role === 'owner') throw forbidden()
      await revoke(tx, member, previous.phone, now)
      record.employees = record.employees.filter((e) => e.id !== id)
      return
    }
    const next = action.employee
    if (previous?.role === 'owner') {
      if (
        id !== actor.id ||
        next.role !== 'owner' ||
        next.state !== 'active' ||
        next.phone !== previous.phone ||
        JSON.stringify(next.branchIds) !== JSON.stringify(previous.branchIds)
      )
        throw forbidden()
      previous.name = next.name
      return
    }
    if (next.role === 'owner') throw forbidden()
    if (!hasBranches(record, next)) throw invalid()
    const phone = normalizePhone(next.phone)
    if (!phone) throw new ApiError(422, 'phone')
    if (
      phone === record.business.contacts.whatsapp ||
      record.employees.some((e) => e !== previous && normalizePhone(e.phone) === phone)
    )
      throw conflict()

    if (previous?.state === 'active') {
      if (phone !== previous.phone || next.state === 'invited') throw conflict()
      if (next.state === 'active') {
        Object.assign(previous, next, { phone })
        return
      }
    }
    if (!previous && next.state !== 'invited') throw invalid()
    if (previous?.state === 'invited' && next.state === 'active') throw conflict()
    if (previous) await revoke(tx, member, previous.phone, now)
    // A re-enabled seat must be proved again under a fresh id. Old sessions cannot come back.
    const employeeId = previous && previous.state !== 'disabled' ? previous.id : randomToken()
    const state = next.state === 'disabled' ? 'disabled' : 'invited'
    const employee: Employee = { ...next, id: employeeId, phone, state }
    if (previous) Object.assign(previous, employee)
    else record.employees.push(employee)
    if (state === 'disabled') return

    const invites = await pending(tx, phone, now)
    if (invites.length >= MAX_PENDING) throw new ApiError(429, 'rate_limited')
    invites.push({
      businessId,
      employeeId,
      inviteId: randomToken(),
      role: next.role,
      expiresAt: iso(now + INVITE_MS),
    })
    await tx.putStaffInvites(phone, invites)
  })
}

async function seat(tx: Tx, member: Member, phone: string) {
  const record = await tx.business(member.businessId)
  if (!record || record.business.id !== member.businessId || record.dataDeletionRequestedAt) return
  const employee = record.employees.find((e) => e.id === member.employeeId)
  if (
    !employee ||
    employee.phone !== phone ||
    employee.role === 'owner' ||
    !hasBranches(record, employee)
  )
    return
  return { record, employee }
}

/** Future sign-ins by a number that accepted a seat must resolve to that seat, never its owner. */
export async function signedStaff(tx: Tx, phone: string) {
  const member = await tx.staffMember(phone)
  if (!member) return
  const current = await seat(tx, member, phone)
  if (current?.employee.state !== 'active') throw forbidden()
  return member
}

export async function startJoin(tx: Tx, phone: string, expiresAt: number, now: number) {
  const invites = await pending(tx, phone, now)
  if (!invites.length) return
  const token = randomToken()
  await tx.setJoinProof(await sha256(token), {
    phone,
    expiresAt: iso(expiresAt),
    inviteIds: invites.map((i) => i.inviteId),
  })
  return token
}

async function grant(tx: Tx, browser: string, now: number) {
  const proof = browser && (await tx.joinProof(browser))
  if (!proof || !(Date.parse(proof.expiresAt) > now)) throw new ApiError(401, 'identity_expired')
  if ((await tx.businessByWhatsapp(proof.phone)) || (await tx.staffMember(proof.phone))) throw conflict()
  const invites = (await pending(tx, proof.phone, now)).filter((i) =>
    proof.inviteIds.includes(i.inviteId),
  )
  return { proof, invites }
}

async function offered(tx: Tx, proof: JoinProof, invite: StaffInvite) {
  const current = await seat(tx, invite, proof.phone)
  if (current?.employee.state !== 'invited' || current.employee.role !== invite.role) return
  return current
}

export async function listInvites(tx: Tx, browser: string, now: number) {
  const { proof, invites } = await grant(tx, browser, now)
  const visible = []
  for (const invite of invites) {
    const current = await offered(tx, proof, invite)
    if (!current) continue
    const { inviteId, expiresAt, role } = invite
    visible.push(
      teamInvite.parse({ inviteId, expiresAt, role, businessName: current.record.business.name }),
    )
  }
  return visible
}

/** The answer carries no identity, business, role, branch or phone supplied by the browser. */
export async function answerInvite(
  tx: Tx,
  browser: string,
  signedIn: boolean,
  input: unknown,
  key: string | null,
  now: number,
) {
  const parsed = joinAction.safeParse(input)
  if (!parsed.success) throw invalid()
  if (!browser) throw new ApiError(401, 'identity_expired')
  return writeOnce(tx, browser, key, parsed.data, now, async () => {
    if (signedIn) throw new ApiError(409, 'account_changed')
    const { proof, invites } = await grant(tx, browser, now)
    const invite = invites.find((i) => i.inviteId === parsed.data.inviteId)
    const current = invite && (await offered(tx, proof, invite))
    if (!invite || !current) throw new ApiError(410, 'expired')
    const { employee, record } = current
    const { phone } = proof
    // Other businesses may have invited this number since the OTP was proved.
    const remaining = (await pending(tx, phone, now)).filter((i) => i.inviteId !== invite.inviteId)
    await tx.putStaffInvites(phone, remaining)
    if (!parsed.data.accept) {
      record.employees = record.employees.filter((e) => e.id !== employee.id)
      await tx.putBusiness(record)
      return
    }
    employee.state = 'active'
    const member = { businessId: record.business.id, employeeId: employee.id }
    await tx.putBusiness(record)
    await tx.setStaffMember(phone, member)
    await tx.setJoinProof(browser, null)
    return member
  })
}
