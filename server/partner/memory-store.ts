/** A store that lives in memory, for local tests only. Nothing survives the process. */
import type {
  BusinessRecord,
  Challenge,
  Member,
  PartnerStore,
  RequestRecord,
  SessionRecord,
  Tx,
} from './store'

export type PartnerData = {
  businesses: Record<string, BusinessRecord>
  requests: RequestRecord[]
  emails: Record<string, Member>
  sessions: Record<string, SessionRecord>
  challenges: Record<string, Challenge>
  sends: Record<string, number[]>
  receipts: Record<string, string>
}

const sameMember = (a: Member, b: Member) =>
  a.businessId === b.businessId && a.employeeId === b.employeeId

function over(data: PartnerData): Tx {
  return {
    business: async (id) => data.businesses[id],
    businessByWhatsapp: async (phone) =>
      Object.values(data.businesses).find((b) => b.business.contacts.whatsapp === phone),
    requests: async (businessId) => data.requests.filter((r) => r.businessId === businessId),
    request: async (id) => data.requests.find((r) => r.view.id === id),
    saveRequest: async (record) => {
      data.requests[data.requests.findIndex((r) => r.view.id === record.view.id)] = record
    },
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
    receipt: async (key) => data.receipts[key],
    putReceipt: async (key, print) => void (data.receipts[key] = print),
  }
}

export function memoryStore(initial: PartnerData) {
  let committed = structuredClone(initial)
  let queue: Promise<unknown> = Promise.resolve()
  const store: PartnerStore & { data(): PartnerData } = {
    transaction(work) {
      const turn = queue.then(async () => {
        const draft = structuredClone(committed)
        const result = await work(over(draft))
        committed = draft
        return result
      })
      queue = turn.catch(() => {})
      return turn
    },
    /** The committed data itself, so a test can look at it or change it between requests. */
    data: () => committed,
  }
  return store
}
