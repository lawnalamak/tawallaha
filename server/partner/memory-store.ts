/** A store that lives in memory, for local tests only. Nothing survives the process. */
import { EXPIRING, expiry } from './expiry'
import { askedKey } from './store'
import type {
  Asked,
  BusinessRecord,
  Challenge,
  Hold,
  Identity,
  Member,
  PartnerStore,
  Receipt,
  SessionRecord,
  JoinProof,
  StaffInvite,
  Tx,
  UsedProof,
} from './store'

export type PartnerData = {
  businesses: Record<string, BusinessRecord>
  emails: Record<string, Member>
  sessions: Record<string, SessionRecord>
  challenges: Record<string, Challenge>
  asked: Record<string, Asked>
  sources: Record<string, number[]>
  sends: Record<string, number[]>
  identities: Record<string, Identity>
  proofs: Record<string, UsedProof>
  receipts: Record<string, Receipt>
  holds: Record<string, Hold>
  staff?: Record<string, Member>
  staffInvites?: Record<string, StaffInvite[]>
  joinProofs?: Record<string, JoinProof>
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
    challengeOf: async (email, owner, browser) => {
      const id = data.asked[askedKey(email, owner, browser)]?.id
      const challenge = id ? data.challenges[id] : undefined
      return challenge && [id!, challenge]
    },
    putChallenge: async (id, challenge) => {
      const { email, owner, browser, expiresAt } = challenge
      data.challenges[id] = challenge
      data.asked[askedKey(email, owner, browser)] = { id, expiresAt }
    },
    deleteChallenge: async (id) => {
      const old = data.challenges[id]
      if (!old) return
      delete data.challenges[id]
      const key = askedKey(old.email, old.owner, old.browser)
      if (data.asked[key]?.id === id) delete data.asked[key]
    },
    sends: async (email) => data.sends[email] ?? [],
    putSends: async (email, times) => void (data.sends[email] = times),
    sourceHits: async (key) => data.sources[key] ?? [],
    putSourceHits: async (key, times) => void (data.sources[key] = times),
    identity: async (hash) => data.identities[hash],
    putIdentity: async (hash, identity) => void (data.identities[hash] = identity),
    deleteIdentity: async (hash) => void delete data.identities[hash],
    proof: async (hash) => data.proofs[hash],
    putProof: async (hash, used) => void (data.proofs[hash] = used),
    receipt: async (key) => data.receipts[key],
    putReceipt: async (key, receipt) => void (data.receipts[key] = receipt),
    deleteReceipt: async (key) => void delete data.receipts[key],
    hold: async (request) => data.holds[request],
    putHold: async (request, hold) => void (data.holds[request] = hold),
    deleteHold: async (request) => void delete data.holds[request],
    staffMember: async (phone) => data.staff?.[phone],
    setStaffMember: async (phone, member) => {
      if (member) (data.staff ??= {})[phone] = member
      else delete data.staff?.[phone]
    },
    staffInvites: async (phone) => data.staffInvites?.[phone] ?? [],
    putStaffInvites: async (phone, invites) => {
      if (invites.length) (data.staffInvites ??= {})[phone] = invites
      else delete data.staffInvites?.[phone]
    },
    joinProof: async (browser) => data.joinProofs?.[browser],
    setJoinProof: async (browser, proof) => {
      if (proof) (data.joinProofs ??= {})[browser] = proof
      else delete data.joinProofs?.[browser]
    },
    unlinkEmail: async (member) => {
      for (const [email, held] of Object.entries(data.emails))
        if (sameMember(held, member)) delete data.emails[email]
    },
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
          for (const [key, value] of Object.entries(draft[kind] ?? {})) {
            const at = (expiry[kind] as (v: unknown) => number)(value)
            if (at <= now) delete draft[kind]?.[key]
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
