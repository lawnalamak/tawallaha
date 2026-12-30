/** إرسال البريد عبر Resend. لا يُكتب الرمز ولا العنوان في أي سجل. */
import type { Env } from './env.js'

export const canMail = (env: Env) => Boolean(env.RESEND_API_KEY?.trim() && env.MAIL_FROM?.trim())

export async function sendMail(env: Env, to: string, subject: string, text: string) {
  if (!canMail(env)) return false
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + env.RESEND_API_KEY,
      },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text }),
    })
    return response.ok
  } catch {
    return false
  }
}

const codeText: Record<string, [string, (code: string) => string]> = {
  ar: [
    'رمز دخولك إلى تولاها',
    (code) => `رمز الدخول: ${code}\nصالح ١٠ دقائق ولمرة واحدة. إن لم تطلبه فتجاهل هذه الرسالة.`,
  ],
  en: [
    'Your Tawallaha sign-in code',
    (code) =>
      `Sign-in code: ${code}\nValid for 10 minutes, one use. If you did not ask for it, ignore this email.`,
  ],
  ur: [
    'تولاها میں داخلے کا کوڈ',
    (code) =>
      `داخلہ کوڈ: ${code}\nیہ ۱۰ منٹ اور ایک بار کے لیے ہے۔ اگر آپ نے نہیں مانگا تو نظر انداز کریں۔`,
  ],
  hi: [
    'Tawallaha साइन-इन कोड',
    (code) => `साइन-इन कोड: ${code}\nयह 10 मिनट और एक बार के लिए है। आपने नहीं माँगा तो अनदेखा करें।`,
  ],
  bn: [
    'Tawallaha সাইন-ইন কোড',
    (code) => `সাইন-ইন কোড: ${code}\nএটি ১০ মিনিট ও একবারের জন্য। আপনি না চাইলে উপেক্ষা করুন।`,
  ],
}

export function sendCode(env: Env, to: string, code: string, lang: string) {
  const [subject, text] = codeText[lang] ?? codeText.en
  return sendMail(env, to, subject, text(code))
}
