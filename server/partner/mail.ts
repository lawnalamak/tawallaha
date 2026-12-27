/**
 * The sign-in code mailer over a Cloudflare Email Service `send_email` binding. It needs no API
 * key. The host owns the binding and the sender address; without either, sending fails.
 */
import { CODE_MINUTES, loginEmail } from '../../shared/contracts/partner'
import type { Mailer } from './email'

/** The part of the binding this uses. */
export type SendEmail = {
  send(message: {
    to: string
    from: { email: string; name: string }
    subject: string
    text: string
    html: string
  }): Promise<{ messageId: string }>
}

const SUBJECT = 'رمز الدخول إلى بوابة شركاء تولاها'

const lines = (code: string) => [
  'رمز الدخول إلى بوابة شركاء تولاها:',
  code,
  `صالح لمدة ${CODE_MINUTES} دقائق، ويُستخدم مرة واحدة.`,
  'إذا لم تطلبه فتجاهل هذه الرسالة، ولا تشاركه مع أحد.',
]

export function emailMailer(
  binding: SendEmail | undefined,
  from: string | undefined,
  { timeoutMs = 8000 }: { timeoutMs?: number } = {},
): Mailer {
  return {
    async sendCode({ to, code }) {
      if (!binding || !loginEmail.safeParse(from).success) throw Error('mail is not configured')
      const [intro, digits, lasts, ignore] = lines(code)
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('the mail provider did not answer')), timeoutMs)
      })
      try {
        const sent = await Promise.race([
          binding.send({
            to,
            from: { email: from!, name: 'تولاها' },
            subject: SUBJECT,
            text: lines(code).join('\n'),
            html:
              `<div dir="rtl" lang="ar"><p>${intro}</p>` +
              `<p dir="ltr" style="font-size:28px;letter-spacing:4px"><b>${digits}</b></p>` +
              `<p>${lasts}</p><p>${ignore}</p></div>`,
          }),
          late,
        ])
        if (!sent?.messageId) throw Error('no message id')
      } catch {
        // What the provider says may repeat the address or the code, so none of it is passed on.
        throw Error('the code could not be sent')
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
