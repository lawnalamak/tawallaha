import {
  PartnerError,
  offerInput,
  type OfferInput,
  type PartnerRequest,
  type RequestCommand,
  type RequestEvent,
} from '../../../../../shared/contracts/partner'
import { activeOffer } from '../../domain/machine'
import { event, iso, nextId } from './seed'

function checkOffer(input: OfferInput, now: number) {
  const offer = offerInput.parse(input)
  if (Date.parse(offer.validUntil) <= now) throw new PartnerError('invalid', 'validity')
  if (Date.parse(offer.startsAt) <= now) throw new PartnerError('invalid', 'start_time')
  return offer
}

/** What each partner command does to a request that is allowed to receive it. */
export function applyCommand(view: PartnerRequest, command: RequestCommand, now: number) {
  const add = (type: RequestEvent['type'], text = '') =>
    view.events.push(event(type, now, 'partner', text))
  const current = activeOffer(view)
  switch (command.type) {
    case 'view':
      view.state = 'open'
      add('viewed')
      return
    case 'send_offer':
    case 'revise_offer': {
      const input = checkOffer(command.offer, now)
      if (current && view.state === 'negotiating') {
        // Same rule as the WhatsApp bid form: a revision after a discount request must be lower.
        if (
          input.kind !== current.kind ||
          input.currency !== current.currency ||
          input.price >= current.price
        )
          throw new PartnerError('invalid', 'not_lower')
      }
      if (current) current.state = 'superseded'
      const revision = view.offers.length + 1
      view.offers.push({ ...input, id: nextId('of'), revision, state: 'active', sentAt: iso(now) })
      if (view.discountRequest) view.discountRequest.answered = true
      view.state = 'offered'
      add(command.type === 'send_offer' ? 'offer_sent' : 'offer_revised')
      return
    }
    case 'withdraw_offer':
      if (current) current.state = 'withdrawn'
      if (view.discountRequest) view.discountRequest.answered = true
      view.state = 'open'
      add('offer_withdrawn', command.reason)
      return
    case 'decline':
      view.state = 'declined'
      add('declined', command.reason)
      return
    case 'ask_clarification':
      if (view.state === 'new') view.state = 'open'
      add('clarification_asked', command.question)
      return
    case 'decline_discount':
      if (view.discountRequest) view.discountRequest.answered = true
      view.state = 'offered'
      add('discount_declined', command.message)
      return
    case 'confirm_appointment':
      view.state = 'scheduled'
      add('appointment_confirmed')
      return
    case 'decline_appointment':
      view.state = 'declined'
      view.appointment = null
      view.contact = null
      add('appointment_declined', command.reason)
      return
    case 'propose_reschedule':
      if (Date.parse(command.startsAt) <= now) throw new PartnerError('invalid', 'start_time')
      view.appointment!.proposedStartsAt = command.startsAt
      add('reschedule_proposed', command.reason)
      return
    case 'start':
      if (view.appointment?.proposedStartsAt) throw new PartnerError('conflict', 'reschedule_pending')
      view.state = 'in_progress'
      add('started')
      return
    case 'add_note':
      add('note', command.text)
      return
    case 'add_proof':
      if (view.proofs.length + command.files.length > 12)
        throw new PartnerError('invalid', 'too_many_files')
      view.proofs.push(...command.files)
      add('proof')
      return
    case 'report_done':
      view.state = 'awaiting_customer'
      add('reported_done', command.summary)
      return
    case 'reply_complaint':
      add('complaint_reply', command.message)
      return
  }
}
