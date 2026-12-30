/**
 * نص الرد من نتيجة التنفيذ. عند رفض عملية يُهمل رد النموذج كله. وحين لا يتغير شيء ولا إشارة رفض،
 * يبقى حارس صياغة: ادّعاء تغيير يُستبدل، وطلب تغيير يُسبق بأنه لم يحدث. الحارس عربي وإنجليزي،
 * ولا يلتقط كل صيغة.
 */
import { asksToChange, claimsCancellation } from '../intelligence/quality/cancellation.js'
import { textFor } from './copy.js'

export type Change = 'created' | 'edited' | 'cancelled'

const not = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|متى|لما)\\s(?:يتم\\s|تم\\s)?)'
const word = '(?<![\\p{L}])'
const end = '(?![\\p{L}])'
const claim = new RegExp(
  [
    `${word}${not}(?:و|ف)?(?:عدلت|غيرت|بدلت|عدلنا|غيرنا)(?:ه|ها| لك|ه لك|ها لك)?${end}`,
    `${word}${not}(?:و|ف)?(?:تم|تمت|جرى)\\s+(?:ال)?(?:تعديل|تغيير|تحديث)`,
    `${word}${not}(?:ال)?(?:تعديل|تغيير|تحديث)\\s+تم${end}`,
    `${word}${not}(?:و|ف)?(?:انعدل|اتعدل|انحدث|اتغير)${end}`,
    `\\b(?:i|we)(?:['’]ve| have)?\\s+(?:now |just |already )?(?:updated|changed|edited|modified|rescheduled)\\b`,
    `\\b(?:has|have) been (?:updated|changed|edited|modified|rescheduled)\\b`,
    `(?:^|[.!]\\s*)(?:updated|changed|rescheduled)\\s*(?:[.!]|$)`,
  ].join('|'),
  'iu',
)
/** مسودة أو ترجمة: صيغة التغيير فيها نص مطلوب لا ادّعاء. */
const drafting = /اكتب|صيغ|صغ لي|صياغة|ترجم|\b(?:draft|write|compose|translat)/iu

const claimsChange = (reply: string) => {
  const told = reply
    .replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f*_~`]/g, '')
    .replace(/[^.!?؟\n،,؛]*[?؟]/g, '') // السؤال لا يدّعي
  return claim.test(told) || claimsCancellation(reply)
}

export function honestReply(input: {
  language: string | undefined
  message: string
  reply: string
  applied: Change[]
  refused: number
  /** أُرسلت للنموذج مهام يمكن تغييرها. */
  open: boolean
  /** عناوين الطلبات حين لا يُعرف المقصود منها. */
  which?: string[]
}) {
  const copy = textFor(input.language, input.message)
  if (input.which?.length && !input.applied.length) return copy.which(input.which.join('، '))
  if (input.refused) {
    const done = [...new Set(input.applied)].map((change) => copy.changed[change])
    return done.length ? [...done, copy.partly].join(' ') : copy.refused
  }
  if (input.applied.length || drafting.test(input.message)) return input.reply
  if (claimsChange(input.reply)) return copy.unchanged
  const said = /ما (?:غيّرت|ألغيت)|nothing was changed|not cancelled/i.test(input.reply)
  if (input.open && asksToChange(input.message) && !said)
    return (copy.unchanged + '\n' + input.reply).slice(0, 4000)
  return input.reply
}
