/** The user is the buyer: they never pay above what they authorised. */
export interface Mandate {
  currency: string
  /** Highest total the user said they would pay. */
  ceiling: number
  /** At or below this, tell the user; accepting still needs their approval unless autoAccept. */
  notifyAt?: number
  autoAccept?: boolean
}

export type Decision = 'accept' | 'notify_user' | 'counter' | 'ask_user'

export function decideOnOffer(price: number, currency: string, mandate: Mandate): Decision {
  if (currency !== mandate.currency) return 'ask_user'
  if (price > mandate.ceiling) return 'counter'
  if (mandate.autoAccept) return 'accept'
  return mandate.notifyAt === undefined || price <= mandate.notifyAt ? 'notify_user' : 'ask_user'
}

/** A counter-offer the assistant may send; never above the ceiling. */
export function clampCounter(proposed: number, mandate: Mandate): number {
  return Math.min(proposed, mandate.ceiling)
}
