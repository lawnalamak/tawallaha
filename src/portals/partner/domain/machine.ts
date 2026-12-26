import type { PartnerRequest, RequestCommand, RequestState } from '../../../../shared/contracts/partner'

export type CommandType = RequestCommand['type']

/** Which partner commands make sense in each state. The backend must enforce the same table. */
export const ALLOWED: Record<RequestState, CommandType[]> = {
  new: ['view', 'send_offer', 'decline', 'ask_clarification'],
  open: ['view', 'send_offer', 'decline', 'ask_clarification'],
  offered: ['view', 'revise_offer', 'withdraw_offer'],
  negotiating: ['view', 'revise_offer', 'decline_discount', 'withdraw_offer'],
  awaiting_approval: ['view', 'confirm_appointment', 'decline_appointment'],
  scheduled: ['view', 'start', 'propose_reschedule', 'add_note'],
  in_progress: ['view', 'add_note', 'add_proof', 'report_done'],
  awaiting_customer: ['view', 'add_proof'],
  disputed: ['view', 'reply_complaint', 'add_note', 'add_proof'],
  completed: ['view'],
  cancelled: ['view'],
  declined: ['view'],
  expired: ['view'],
  closed: ['view'],
}

export const can = (request: Pick<PartnerRequest, 'state'>, command: CommandType) =>
  ALLOWED[request.state].includes(command)

export const activeOffer = (request: Pick<PartnerRequest, 'offers'>) =>
  [...request.offers].reverse().find((o) => o.state === 'active' || o.state === 'accepted')

export const offerTotal = (offer: { price: number; extras: { amount: number }[] }) =>
  Math.round((offer.price + offer.extras.reduce((sum, x) => sum + x.amount, 0)) * 100) / 100

/** The one thing the partner should do next, or why there is nothing to do. */
export type NextStep =
  | { action: 'offer' | 'revise' | 'confirm' | 'start' | 'finish' | 'complaint' }
  | { wait: 'customer_choice' | 'customer_confirmation' }
  | { done: 'completed' | 'cancelled' | 'declined' | 'expired' | 'closed' }

export function nextStep(state: RequestState): NextStep {
  switch (state) {
    case 'new':
    case 'open':
      return { action: 'offer' }
    case 'negotiating':
      return { action: 'revise' }
    case 'awaiting_approval':
      return { action: 'confirm' }
    case 'scheduled':
      return { action: 'start' }
    case 'in_progress':
      return { action: 'finish' }
    case 'disputed':
      return { action: 'complaint' }
    case 'offered':
      return { wait: 'customer_choice' }
    case 'awaiting_customer':
      return { wait: 'customer_confirmation' }
    default:
      return { done: state }
  }
}

/** Position on the five-stage rail shown on a request: offer, choice, appointment, work, done. */
export const STAGES = ['offer', 'choice', 'appointment', 'work', 'done'] as const
export function stageIndex(state: RequestState) {
  if (state === 'new' || state === 'open') return 0
  if (state === 'offered' || state === 'negotiating') return 1
  if (state === 'awaiting_approval') return 2
  if (state === 'scheduled' || state === 'in_progress' || state === 'disputed') return 3
  if (state === 'awaiting_customer' || state === 'completed') return 4
  return -1
}
