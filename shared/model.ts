export const categories = ['ac', 'print', 'tow'] as const
export type Category = (typeof categories)[number]
export type Draft = {
  category?: Category
  area?: string
  when?: string
  details?: string
  budget?: number
  contact?: 'private' | 'messages' | 'call'
  urgent?: boolean
  safe?: boolean
}
export type Intake = {
  draft: Draft
  question?: string
  danger?: string
  summary: string
}
export type Provider = { id: string; name: string; category: Category }
export type Status =
  | 'searching'
  | 'offers'
  | 'pending'
  | 'confirmed'
  | 'working'
  | 'review'
  | 'completed'
  | 'cancelled'
  | 'disputed'
  | 'unavailable'
export type Offer = {
  id: string
  providerId: string
  price: number
  slot: string
  terms: string
  expiresAt?: string
  kind: 'visit' | 'total'
  state: 'active' | 'withdrawn' | 'negotiating' | 'superseded' | 'expired'
}
export type Job = {
  id: string
  draft: Draft
  status: Status
  selectedId?: string | null
  createdAt: string
  providers: string[]
  declined: string[]
  offers: Offer[]
  events: { at: string; text: string }[]
}
export type Snapshot = { jobs: Job[]; providers: Provider[] }
export type Action =
  | 'offer'
  | 'decline'
  | 'withdraw'
  | 'negotiate'
  | 'select'
  | 'confirm'
  | 'start'
  | 'finish'
  | 'complete'
  | 'dispute'
  | 'cancel'
