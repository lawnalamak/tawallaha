/**
 * A stand-in for the WhatsApp side of shared/contracts/partner/phone.ts, following TA-18's rules.
 * Tests only. `prove` plays the owner of a number sending the message; nothing is sent anywhere.
 * The link it returns carries the state, so a test can read what the browser was given.
 */
import { PartnerError } from '../../shared/contracts/partner'
import type { PhoneHandoff, PhoneStart, PhoneStarted } from '../../shared/contracts/partner/phone'
import type {
  PhoneCodeProof,
  PhoneCodeSend,
  PhoneCodeSent,
  PhoneCodeVerify,
} from '../../shared/contracts/partner/phone-code'

export const STANDIN_LINK = 'https://wa.me/966530999475?text='
/** The number the stand-in says its codes come from. No such message exists. */
export const STANDIN_FROM = '966500009999'

type Challenge = {
  state: string
  phone: string
  code: string
  expires: number
  resendAt: number
  attempts: number
}

/** A PhoneProofs, with switches. */
export function phoneStandIn(now: () => number = Date.now, { codes = false } = {}) {
  const challenges = new Map<string, Challenge>()
  const sixDigits = () =>
    String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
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

    /** Codes: what was asked, and what would have reached a phone. */
    asked: [] as PhoneCodeSend[],
    sent: [] as { to: string; code: string }[],
    verifications: 0,
    disabled: false,
    noWhatsapp: new Set<string>(),
    /** The message goes, and the answer is lost on the way back. */
    lost: false,
    sentAnswer: null as null | ((answer: PhoneCodeSent) => unknown),
    code: undefined as
      | undefined
      | {
          send(input: PhoneCodeSend): Promise<PhoneCodeSent>
          verify(input: PhoneCodeVerify): Promise<PhoneCodeProof>
        },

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
  if (codes)
    standIn.code = {
      async send(input) {
        if (standIn.down) throw Error('WhatsApp did not answer')
        if (standIn.disabled) throw new PartnerError('unavailable', 'code_disabled')
        if (standIn.noWhatsapp.has(input.phone)) throw new PartnerError('invalid', 'no_whatsapp')
        if (!input.consent) throw new PartnerError('invalid', 'consent_required')
        standIn.asked.push(input)
        const { state, phone } = input
        let [id, held] = [...challenges].find(
          ([, c]) => c.state === state && c.phone === phone && c.expires > now(),
        ) ?? [hex(), undefined]
        const resend = !!held && input.challengeId === id
        if (resend && held!.resendAt > now()) throw new PartnerError('rate_limited', 'resend_wait')
        // Asked again for a code that is still fresh: the same one, and no second message.
        if (!held || resend || held.resendAt <= now()) {
          held = {
            state,
            phone,
            code: sixDigits(),
            expires: now() + 10 * 60_000,
            resendAt: now() + 60_000,
            attempts: 0,
          }
          challenges.set(id, held)
          standIn.sent.push({ to: phone, code: held.code })
        }
        if (standIn.lost) throw Error('the answer was lost')
        const answer: PhoneCodeSent = {
          accepted: true,
          challengeId: id,
          from: STANDIN_FROM,
          expiresAt: held.expires,
          resendAt: held.resendAt,
        }
        return (standIn.sentAnswer ? standIn.sentAnswer(answer) : answer) as PhoneCodeSent
      },
      async verify({ state, challengeId, code, register }) {
        if (standIn.down) throw Error('WhatsApp did not answer')
        standIn.verifications++
        const held = challenges.get(challengeId)
        if (!held || held.expires <= now()) throw new PartnerError('expired', 'code_expired')
        if (held.state !== state) throw new PartnerError('forbidden', 'other_browser')
        if (held.attempts >= 5) throw new PartnerError('rate_limited', 'too_many_attempts')
        if (held.code !== code) {
          held.attempts++
          throw new PartnerError('invalid', 'wrong_code')
        }
        challenges.delete(challengeId)
        const existing = standIn.accounts.has(held.phone)
        if (!existing && register)
          standIn.accounts.set(held.phone, { ...register, receiving: false, consentedAt: null })
        const account = standIn.accounts.get(held.phone)
        const handoff: PhoneCodeProof = {
          phone: held.phone,
          ...(account ? { account } : {}),
          proof: { id: hex(), state, expiresAt: now() + 5 * 60_000 },
          existing,
        }
        return (standIn.answer ? standIn.answer(handoff) : handoff) as PhoneCodeProof
      },
    }
  return standIn
}
