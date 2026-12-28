/**
 * shared/contracts/partner/phone.ts and phone-code.ts over the Service Binding: the WhatsApp side
 * of signing in by phone. A host that gives the portal no such source has no sign-in by phone, and
 * one that does not ask for codes sends none.
 */
import { z } from 'zod'
import type { ErrorCode } from '../../shared/contracts/partner'
import {
  phoneHandoff,
  phoneStarted,
  type PhoneClaim,
  type PhoneHandoff,
  type PhoneStart,
  type PhoneStarted,
} from '../../shared/contracts/partner/phone'
import {
  phoneCodeProof,
  phoneCodeSent,
  type PhoneCodeProof,
  type PhoneCodeSend,
  type PhoneCodeSent,
  type PhoneCodeVerify,
} from '../../shared/contracts/partner/phone-code'
import { callRecord, type Binding } from './binding'

export type PhoneProofs = {
  start(input: PhoneStart): Promise<PhoneStarted>
  /** Spends the proof, unless it belongs to another browser. */
  claim(input: PhoneClaim): Promise<PhoneHandoff>
  /** A code sent to the number and typed on the same page. Absent: no code is offered. */
  code?: PhoneCodes
}

const receipt = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('pending') }),
  z.strictObject({ status: z.literal('delivered') }),
  z.strictObject({ status: z.literal('failed'), reason: z.literal('service').optional() }),
])

export type PhoneCodes = {
  status?(input: { state: string; phone: string; challengeId: string }): Promise<z.infer<typeof receipt>>
  send(input: PhoneCodeSend): Promise<PhoneCodeSent>
  /** Spends the code when it is right. */
  verify(input: PhoneCodeVerify): Promise<PhoneCodeProof>
}

type Refusal = 'invalid' | 'rate_limited' | 'other_browser' | 'expired'
const REFUSED: Record<Refusal, [ErrorCode, string?]> = {
  invalid: ['invalid', 'invalid'],
  rate_limited: ['rate_limited', 'rate_limited'],
  other_browser: ['forbidden', 'other_browser'],
  expired: ['expired', 'proof_expired'],
}

/** Every one of these says nothing was sent. */
const CODE_REFUSED = {
  invalid: ['invalid', 'invalid'],
  consent_required: ['invalid', 'consent_required'],
  no_whatsapp: ['invalid', 'no_whatsapp'],
  wrong_code: ['invalid', 'wrong_code'],
  disabled: ['unavailable', 'code_disabled'],
  rate_limited: ['rate_limited', 'rate_limited'],
  send_limit: ['rate_limited', 'send_limit'],
  resend_wait: ['rate_limited', 'resend_wait'],
  too_many_attempts: ['rate_limited', 'too_many_attempts'],
  other_browser: ['forbidden', 'other_browser'],
  expired: ['expired', 'code_expired'],
} satisfies Record<string, [ErrorCode, string]>

export function bindingPhone(
  binding: Binding | undefined,
  { timeoutMs = 5000, codes = false }: { timeoutMs?: number; codes?: boolean } = {},
): PhoneProofs {
  const code: PhoneCodes = {
    status: (input) =>
      callRecord(binding, 'partner/phone/code/status', input, receipt, CODE_REFUSED, 3500),
    send: (input) =>
      callRecord(binding, 'partner/phone/code/send', input, phoneCodeSent, CODE_REFUSED, timeoutMs),
    verify: (input) =>
      callRecord(binding, 'partner/phone/code/verify', input, phoneCodeProof, CODE_REFUSED, timeoutMs),
  }
  return {
    ...(codes ? { code } : {}),
    start: (input) =>
      callRecord(binding, 'partner/phone/start', input, phoneStarted, REFUSED, timeoutMs),
    claim: (input) =>
      callRecord(binding, 'partner/phone/claim', input, phoneHandoff, REFUSED, timeoutMs),
  }
}
