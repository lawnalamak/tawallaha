/**
 * PartnerStore on a Durable Object's storage. One object holds the whole portal. The runtime runs
 * its storage transactions one at a time and lands each whole or not at all; durable.test.ts
 * checks both on a local runtime.
 */
import { EXPIRING, expiry } from './expiry'
import type { BusinessRecord, Member, PartnerStore, Tx } from './store'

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
  return {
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
    challenge: (id) => db.get(`challenges:${id}`),
    async challengesFor(email, owner) {
      const all = await db.list<Awaited<ReturnType<Tx['challenge']>>>({ prefix: 'challenges:' })
      return [...all]
        .map(([key, c]) => [key.slice('challenges:'.length), c!] as [string, NonNullable<typeof c>])
        .filter(([, c]) => c.email === email && c.owner === owner)
    },
    putChallenge: (id, challenge) => put(`challenges:${id}`, challenge),
    deleteChallenge: (id) => drop(`challenges:${id}`),
    sends: async (email) => (await db.get<number[]>(`sends:${email}`)) ?? [],
    putSends: (email, times) => put(`sends:${email}`, times),
    identity: (hash) => db.get(`identities:${hash}`),
    putIdentity: (hash, identity) => put(`identities:${hash}`, identity),
    deleteIdentity: (hash) => drop(`identities:${hash}`),
    receipt: (key) => db.get(`receipts:${key}`),
    putReceipt: (key, receipt) => put(`receipts:${key}`, receipt),
    deleteReceipt: (key) => drop(`receipts:${key}`),
    hold: (request) => db.get(`holds:${request}`),
    putHold: (request, hold) => put(`holds:${request}`, hold),
    deleteHold: (request) => drop(`holds:${request}`),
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
