/**
 * An optional sign-in code mailer over Resend, the provider the Individuals app uses, with the same
 * two settings: RESEND_API_KEY and MAIL_FROM. The host owns both; without them sending fails.
 * Nothing is logged.
 */
import { loginEmail } from '../../shared/contracts/partner'
import type { Mailer } from './email'
import { codeMessage } from './mail'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** `address` or `Name <address>`, on one line. */
function validSender(from: string) {
  const named = /^[^<>\r\n]*<([^<>\r\n]+)>$/.exec(from)
  return loginEmail.safeParse(named ? named[1] : from).success
}

export function resendMailer(
  apiKey: string | undefined,
  from: string | undefined,
  { timeoutMs = 8000, fetch: send = fetch }: { timeoutMs?: number; fetch?: Fetch } = {},
): Mailer {
  return {
    async sendCode({ to, code }) {
      if (!apiKey?.trim() || !from || !validSender(from)) throw Error('mail is not configured')
      try {
        const response = await send('https://api.resend.com/emails', {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({ from, to: [to], ...codeMessage(code) }),
        })
        const answer = response.ok ? ((await response.json()) as { id?: unknown }) : null
        if (typeof answer?.id !== 'string' || !answer.id) throw Error('not accepted')
      } catch {
        // What the provider says may repeat the address or the code, so none of it is passed on.
        throw Error('the code could not be sent')
      }
    },
  }
}
