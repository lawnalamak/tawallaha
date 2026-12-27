/**
 * shared/contracts/partner/phone.ts over the Service Binding: the WhatsApp side of signing in by
 * phone. A host that gives the portal no such source has no sign-in by phone.
 */
import type { ErrorCode } from '../../shared/contracts/partner'
import {
  phoneHandoff,
  phoneStarted,
  type PhoneClaim,
  type PhoneHandoff,
  type PhoneStart,
  type PhoneStarted,
} from '../../shared/contracts/partner/phone'
import { callRecord, type Binding } from './binding'

export type PhoneProofs = {
  start(input: PhoneStart): Promise<PhoneStarted>
  /** Spends the proof, unless it belongs to another browser. */
  claim(input: PhoneClaim): Promise<PhoneHandoff>
}

type Refusal = 'invalid' | 'rate_limited' | 'other_browser' | 'expired'
const REFUSED: Record<Refusal, [ErrorCode, string?]> = {
  invalid: ['invalid', 'invalid'],
  rate_limited: ['rate_limited', 'rate_limited'],
  other_browser: ['forbidden', 'other_browser'],
  expired: ['expired', 'proof_expired'],
}

export function bindingPhone(
  binding: Binding | undefined,
  { timeoutMs = 5000 }: { timeoutMs?: number } = {},
): PhoneProofs {
  return {
    start: (input) =>
      callRecord(binding, 'partner/phone/start', input, phoneStarted, REFUSED, timeoutMs),
    claim: (input) =>
      callRecord(binding, 'partner/phone/claim', input, phoneHandoff, REFUSED, timeoutMs),
  }
}
