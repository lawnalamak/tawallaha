/**
 * A stand-in for the WhatsApp side of shared/contracts/partner/phone.ts, following TA-18's rules.
 * Tests only. `prove` plays the owner of a number sending the message; nothing is sent anywhere.
 * The link it returns carries the state, so a test can read what the browser was given.
 */
import { PartnerError } from '../../shared/contracts/partner'
import type { PhoneHandoff, PhoneStart, PhoneStarted } from '../../shared/contracts/partner/phone'

export const STANDIN_LINK = 'https://wa.me/966530999475?text='

/** A PhoneProofs, with switches. */
export function phoneStandIn(now: () => number = Date.now) {
  const waiting = new Map<string, { state: string; phone: string; expires: number }>()
  const hex = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')

  const standIn = {
    /** Fail every call. */
    down: false,
    /** Refuse new starts, as past WhatsApp's own limit. */
    limited: false,
    /** Replaces the link, or edits what a claim answers: a WhatsApp side that misbehaves. */
    link: null as null | string,
    answer: null as null | ((handoff: PhoneHandoff) => unknown),
    accounts: new Map<string, NonNullable<PhoneHandoff['account']>>(),
    started: [] as PhoneStart[],
    claims: 0,

    /** The owner of `phone` sends the ready message; returns the proof in the reply's link. */
    prove(state: string, phone: string) {
      const proof = hex()
      waiting.set(proof, { state, phone, expires: now() + 5 * 60_000 })
      return proof
    },
    async start(input: PhoneStart): Promise<PhoneStarted> {
      if (standIn.down) throw Error('WhatsApp did not answer')
      if (standIn.limited) throw new PartnerError('rate_limited')
      standIn.started.push(input)
      return { link: standIn.link ?? STANDIN_LINK + input.state, expiresAt: now() + 10 * 60_000 }
    },
    async claim({ state, proof }: { state: string; proof: string }): Promise<PhoneHandoff> {
      if (standIn.down) throw Error('WhatsApp did not answer')
      standIn.claims++
      const found = waiting.get(proof)
      if (!found || found.expires <= now()) throw new PartnerError('expired', 'proof_expired')
      if (found.state !== state) throw new PartnerError('forbidden', 'other_browser')
      waiting.delete(proof)
      const account = standIn.accounts.get(found.phone)
      const handoff: PhoneHandoff = {
        phone: found.phone,
        ...(account ? { account } : {}),
        proof: { id: hex(), state, expiresAt: found.expires },
      }
      return (standIn.answer ? standIn.answer(handoff) : handoff) as PhoneHandoff
    },
  }
  return standIn
}
