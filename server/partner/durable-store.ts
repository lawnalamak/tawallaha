/**
 * PartnerStore on a Durable Object's storage. One object holds the whole portal. The runtime runs
 * its storage transactions one at a time and lands each whole or not at all; durable.test.ts
 * checks both on a local runtime.
 */
import { EXPIRING, expiry } from './expiry'
import { dispatchStore } from './opportunities'
import { askedKey, type Asked, type BusinessRecord, type Challenge } from './store'
import type { Member, PartnerStore, StaffInvite, Tx } from './store'

export type StorageOps = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
  list<T>(options: { prefix: string }): Promise<Map<string, T>>
}
/** The part of `DurableObjectStorage` this layer uses. */
export type ObjectStorage = StorageOps & {
  transaction<T>(work: (txn: StorageOps) => Promise<T>): Promise<T>
  getAlarm(): Promise<number | null>
  setAlarm(at: number): Promise<unknown>
  deleteAlarm(): Promise<unknown>
}

const memberKey = (member: Member) => `emailof:${member.businessId}:${member.employeeId}`

function over(db: StorageOps): Tx {
  const put = async (key: string, value: unknown) => void (await db.put(key, value))
  const drop = async (key: string) => void (await db.delete(key))
  const business = (id: string) => db.get<BusinessRecord>(`business:${id}`)
  const challenge = (id: string) => db.get<Challenge>(`challenges:${id}`)
  const askedAt = (email: string, owner: string, browser: string) =>
    `asked:${askedKey(email, owner, browser)}`
  return {
    dispatch: dispatchStore(db),
    business,
    async businessByWhatsapp(phone) {
      const id = await db.get<string>(`whatsapp:${phone}`)
      return id ? business(id) : undefined
    },
    async putBusiness(record) {
      await put(`business:${record.business.id}`, record)
      const phone = record.business.contacts.whatsapp
      if (phone) await put(`whatsapp:${phone}`, record.business.id)
    },
    emailMember: (email) => db.get(`email:${email}`),
    emailOf: async (member) => (await db.get<string>(memberKey(member))) ?? null,
    async linkEmail(email, member) {
      const old = await db.get<string>(memberKey(member))
      if (old) await drop(`email:${old}`)
      await put(`email:${email}`, member)
      await put(memberKey(member), email)
    },
    session: (hash) => db.get(`sessions:${hash}`),
    putSession: (hash, record) => put(`sessions:${hash}`, record),
    deleteSession: (hash) => drop(`sessions:${hash}`),
    challenge,
    async challengeOf(email, owner, browser) {
      const id = (await db.get<Asked>(askedAt(email, owner, browser)))?.id
      const found = id ? await challenge(id) : undefined
      return found && [id!, found]
    },
    async putChallenge(id, value) {
      const { email, owner, browser, expiresAt } = value
      await put(`challenges:${id}`, value)
      await put(askedAt(email, owner, browser), { id, expiresAt })
    },
    async deleteChallenge(id) {
      const old = await challenge(id)
      if (!old) return
      await drop(`challenges:${id}`)
      const key = askedAt(old.email, old.owner, old.browser)
      if ((await db.get<Asked>(key))?.id === id) await drop(key)
    },
    sends: async (email) => (await db.get<number[]>(`sends:${email}`)) ?? [],
    putSends: (email, times) => put(`sends:${email}`, times),
    sourceHits: async (key) => (await db.get<number[]>(`sources:${key}`)) ?? [],
    putSourceHits: (key, times) => put(`sources:${key}`, times),
    identity: (hash) => db.get(`identities:${hash}`),
    putIdentity: (hash, identity) => put(`identities:${hash}`, identity),
    deleteIdentity: (hash) => drop(`identities:${hash}`),
    proof: (hash) => db.get(`proofs:${hash}`),
    putProof: (hash, used) => put(`proofs:${hash}`, used),
    receipt: (key) => db.get(`receipts:${key}`),
    putReceipt: (key, receipt) => put(`receipts:${key}`, receipt),
    deleteReceipt: (key) => drop(`receipts:${key}`),
    hold: (request) => db.get(`holds:${request}`),
    putHold: (request, hold) => put(`holds:${request}`, hold),
    deleteHold: (request) => drop(`holds:${request}`),
    staffMember: (phone) => db.get(`staff:${phone}`),
    setStaffMember: (phone, member) => (member ? put(`staff:${phone}`, member) : drop(`staff:${phone}`)),
    staffInvites: async (phone) => (await db.get<StaffInvite[]>(`staffInvites:${phone}`)) ?? [],
    putStaffInvites: (phone, invites) =>
      invites.length ? put(`staffInvites:${phone}`, invites) : drop(`staffInvites:${phone}`),
    joinProof: (browser) => db.get(`joinProofs:${browser}`),
    setJoinProof: (browser, proof) =>
      proof ? put(`joinProofs:${browser}`, proof) : drop(`joinProofs:${browser}`),
    async unlinkEmail(member) {
      const email = await db.get<string>(memberKey(member))
      if (!email) return
      const held = await db.get<Member>(`email:${email}`)
      if (held && memberKey(held) === memberKey(member)) await drop(`email:${email}`)
      await drop(memberKey(member))
    },
  }
}

export function durableStore(storage: ObjectStorage): PartnerStore {
  return {
    transaction: (work) => storage.transaction((db) => work(over(db))),
    purge: (now) =>
      storage.transaction(async (db) => {
        let next: number | null = null
        for (const kind of EXPIRING)
          for (const [key, value] of await db.list<unknown>({ prefix: `${kind}:` })) {
            const at = (expiry[kind] as (v: unknown) => number)(value)
            if (at <= now) await db.delete(key)
            else next = next === null ? at : Math.min(next, at)
          }
        return next
      }),
  }
}
