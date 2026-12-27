/** A store that lives in memory, for local tests only. Nothing survives the process. */
import { EXPIRING, expiry } from './expiry'
import type {
  BusinessRecord,
  Challenge,
  Hold,
  Identity,
  Member,
  PartnerStore,
  Receipt,
  SessionRecord,
  Tx,
} from './store'

export type PartnerData = {
  businesses: Record<string, BusinessRecord>
  emails: Record<string, Member>
  sessions: Record<string, SessionRecord>
  challenges: Record<string, Challenge>
  sends: Record<string, number[]>
  identities: Record<string, Identity>
  receipts: Record<string, Receipt>
  holds: Record<string, Hold>
}

const sameMember = (a: Member, b: Member) =>
  a.businessId === b.businessId && a.employeeId === b.employeeId

function over(data: PartnerData): Tx {
  return {
    business: async (id) => data.businesses[id],
    businessByWhatsapp: async (phone) =>
      Object.values(data.businesses).find((b) => b.business.contacts.whatsapp === phone),
    putBusiness: async (record) => void (data.businesses[record.business.id] = record),
    emailMember: async (email) => data.emails[email],
    emailOf: async (member) =>
      Object.keys(data.emails).find((email) => sameMember(data.emails[email], member)) ?? null,
    linkEmail: async (email, member) => {
      for (const [known, held] of Object.entries(data.emails))
        if (sameMember(held, member)) delete data.emails[known]
      data.emails[email] = member
    },
    session: async (hash) => data.sessions[hash],
    putSession: async (hash, record) => void (data.sessions[hash] = record),
    deleteSession: async (hash) => void delete data.sessions[hash],
    challenge: async (id) => data.challenges[id],
    challengesFor: async (email, owner) =>
      Object.entries(data.challenges).filter(([, c]) => c.email === email && c.owner === owner),
    putChallenge: async (id, challenge) => void (data.challenges[id] = challenge),
    deleteChallenge: async (id) => void delete data.challenges[id],
    sends: async (email) => data.sends[email] ?? [],
    putSends: async (email, times) => void (data.sends[email] = times),
    identity: async (hash) => data.identities[hash],
    putIdentity: async (hash, identity) => void (data.identities[hash] = identity),
    deleteIdentity: async (hash) => void delete data.identities[hash],
    receipt: async (key) => data.receipts[key],
    putReceipt: async (key, receipt) => void (data.receipts[key] = receipt),
    deleteReceipt: async (key) => void delete data.receipts[key],
    hold: async (request) => data.holds[request],
    putHold: async (request, hold) => void (data.holds[request] = hold),
    deleteHold: async (request) => void delete data.holds[request],
  }
}

export function memoryStore(initial: PartnerData) {
  let committed = structuredClone(initial)
  let queue: Promise<unknown> = Promise.resolve()
  /** One at a time, on a copy that replaces the data only if `work` resolves. */
  function run<T>(work: (draft: PartnerData) => Promise<T>) {
    const turn = queue.then(async () => {
      const draft = structuredClone(committed)
      const result = await work(draft)
      committed = draft
      return result
    })
    queue = turn.catch(() => {})
    return turn
  }
  const store: PartnerStore & { data(): PartnerData } = {
    transaction: (work) => run((draft) => work(over(draft))),
    purge(now) {
      return run(async (draft) => {
        let next: number | null = null
        for (const kind of EXPIRING)
          for (const [key, value] of Object.entries(draft[kind])) {
            const at = (expiry[kind] as (v: unknown) => number)(value)
            if (at <= now) delete draft[kind][key]
            else next = next === null ? at : Math.min(next, at)
          }
        return next
      })
    },
    /** The committed data itself, so a test can look at it or change it between requests. */
    data: () => committed,
  }
  return store
}
