import { plain } from './cancellation.js'

/**
 * A shop's automatic greeting, away note or opening-hours card, sent with nothing asked of the
 * assistant. It needs two business-voice signs, and any question or request in the message means a
 * person wants help with it.
 */
const asks =
  /[?؟]|(?<![\p{L}])(?:أبي|ابي|أبغى|ابغى|عايز|عاوز|بدي|داير|لخص|لخصلي|ترجم|صيغ|اكتب|رد|متى|وين|كم|وش|شو|ايش|إيش|ليش|كيف|ساعدني|ممكن)(?![\p{L}])|\b(?:can you|could you|summari[sz]e|translate|find|write|what|when|how)\b/iu
const signs = [
  /(?:شكرا|نشكر)\p{L}*\s+(?:على\s+)?(?:ل?تواصلك|ل?تواصلكم|ل?مراسلتنا|ل?مراسلتك)|\bthank(?:s| you) for (?:contacting|reaching out|messaging)\b/iu,
  /(?<![\p{L}])(?:أهلا|اهلا|مرحبا)\s+(?:بك|بكم)\s+في(?![\p{L}])|عميلنا العزيز|عزيزنا العميل|\bwelcome to\b/iu,
  /خارج\s+(?:أوقات\s+|ساعات\s+)?(?:العمل|الدوام)|(?:أوقات|ساعات)\s+(?:الدوام|العمل)|\bwe(?:['’]re| are) (?:currently )?(?:away|closed|unavailable)\b|\bbusiness hours\b/iu,
  /سنرد|سيتم الرد|نرد عليكم|سنتواصل معكم|سيتم التواصل|\bwill (?:reply|respond|get back)\b/iu,
]

export function isStoreAutoReply(text: string) {
  const value = plain(text)
  if (value.length > 600 || asks.test(value)) return false
  return signs.filter((sign) => sign.test(value)).length >= 2
}
