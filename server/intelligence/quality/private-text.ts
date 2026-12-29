import { plain } from './cancellation.js'

/**
 * Whether text carries a personal value that must not leave for a public search. It looks for the
 * value or for a possessive that introduces one, so that a phone repair shop, digital printing, a
 * shop sign or a public street stay searchable. A backstop over wording, not proof of privacy.
 */
const not = '(?<![\\p{L}])'
const end = '(?![\\p{L}])'
const near = '[^.!?؟\\n]{0,40}'
// A value announced by a word or sign: "… هو …", "… is …", "…: …", or digits straight after.
const given = '\\s*(?:(?:هو|هي|is)(?![\\p{L}])|[:=]|\\p{Nd})'
const secretWord = `${not}(?:كلمة المرور|كلمة السر|الباسورد|الرقم السري|رمز التحقق|الرمز|otp|password|passcode|pin)`

const patterns = [
  // Values that are private wherever they appear
  '\\S+@\\S+\\.\\S+',
  '(?:^|\\s)@[\\w.]{3,}',
  'https?:|www\\.',
  '(?:\\p{Nd}[\\s().،-]*){7}',
  '\\b(?:sk|pk|ghp|gho|xox[abp])[-_][\\w-]{8,}',
  '\\b(?=[\\w-]*\\d)(?=[\\w-]*[a-z])[\\w-]{20,}',
  '\\b(?:token|secret|api[_ -]?key)\\s*[:=]',
  `${secretWord}\\s*(?:(?:حقتي|حقي|تبعي|تاعي|بتاعي|هي|هو|is)\\s+|[:=]\\s*)?(?=[\\w]*\\p{Nd})[\\w!@#$%^&*]{3,}`,
  // A possessive that introduces who or where the person is
  `${not}(?:اسمي|عنواني|هويتي|ايميلي|إيميلي)${end}`,
  `${not}(?:رقمي|جوالي|هاتفي|تلفوني|موبايلي)${given}`,
  `${not}هذا رقمي`,
  `${not}(?:ساكن|ساكنة|ساكنين|بيتي|منزلي|شقتي|فيلتي)${end}${near}\\p{Nd}`,
  `${not}(?:حسابي|بطاقتي|لوحتي|لوحة سيارتي|اقامتي|إقامتي|جوازي|جواز سفري)${end}${near}\\p{Nd}{3}`,
  // An exact address, even without saying it is theirs
  `(?:فيلا|عمارة|مبنى|شقة)\\s+رقم\\s*\\p{Nd}`,
  `شارع${near}(?:فيلا|عمارة|مبنى|شقة)\\s*\\p{Nd}+(?![\\p{Nd}]|\\s*(?:غرف|غرفة|ادوار|أدوار|نوم))`,
  '\\bmy (?:name|address)\\b',
  `\\bmy (?:phone|mobile|number|e-?mail|passport|password|iban|otp|pin|code)(?:\\s+(?:number|no\\.?|address|code))?${given}`,
  'پاس ورڈ|میرا نام|میرا پتہ|میرا نمبر|मेरा नाम|मेरा पता|मेरा नंबर|पासवर्ड|আমার নাম|আমার ঠিকানা|আমার নম্বর|পাসওয়ার্ড',
]
const found = new RegExp(patterns.join('|').normalize('NFKC'), 'iu')

export const holdsPrivateData = (text: string) => found.test(plain(text))
