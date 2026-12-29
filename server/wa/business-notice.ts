import { isStoreAutoReply } from '../intelligence/quality/auto-reply.js'

// A merchant's automatic acknowledgement is not a new request. Inspect the
// message, never the sender's profile. A business number can also be a customer.
const fold = (s: string) => s.normalize('NFKC').toLowerCase()
  .replace(/[\p{M}\p{Cf}ـ]/gu, '').replace(/[إأآ]/gu, 'ا')
  .replace(/[^\p{L}\p{N}؟?]+/gu, ' ').trim()

const hours = /^(?:(?:مرحبا|اهلا|السلام عليكم|hello|hi) )?(?:ساعات العمل|اوقات العمل|مواعيد العمل|اوقات الدوام|ساعات الدوام|(?:business|working|opening|office) hours) /u
const timeWords = /^(?:\p{N}+|السبت|الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعة|يوميا|كل|يوم|من|حتى|الى|الساعة|صباحا|مساء|ظهرا|ص|م|daily|from|to|until|am|pm|(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/u
const acknowledgement = /^(?:(?:مرحبا|اهلا|حياك الله|السلام عليكم|يا هلا) (?:بك |بكم )?(?:في |لدى )?|(?:شكرا|نشكر) (?:لك |لكم )?لتواصلك|وصلتنا رسالتك|تم استلام رسالتك|thank(?:s| you) for (?:contacting|messaging)|welcome to |we (?:have )?received your message)/u
const welcomeCard = /^(?:اهلا (?:بك|بكم)|مرحبا (?:بك|بكم)) في (?:متجر|محل|مؤسسة|شركة|مطعم|صيدلية|ورشة) [\p{L}\p{N} ]+$/u
const away = /(?:خارج (?:ساعات|اوقات|مواعيد) (?:العمل|الدوام)|سنرد عليك|سيتم الرد|نعتذر عن تاخر الرد|سنتواصل معك|outside (?:our )?(?:business|working|opening|office) hours|we (?:will|ll) (?:reply|get back to you))/u
const request = /[؟?]|(?:^| )(?:ابحث|احجز|عندي|تقدر|كم|فيه|هذا|هذه|اشرح|لخص|هل|وشرايك|ابي|ابغى|ابغا|احتاج|اريد|ممكن|دور|دوري|كلم|رتب|ترجم|اكتب لي|ساعدني|وش|كيف|متى|بكم|ليش|عايز|عاوز|داير|بدي|محتاج|عاوزة|بديش|محتاجه|بغيت|ممكن|عندي طلب|وين|شو|ايش|لخصلي|صيغ|حجزت|طلبي|الغ|الغي|وقف|اوقف|احذف|i need|i want|can you|could you|please|translate|find|write|when|how|what|summarize|summarise|cancel|stop)(?: |$)/u

export function businessNotice(text: string): boolean {
  const line = fold(text)
  if (request.test(line.replace(/^(اهلا|مرحبا) بكم في /u, ''))) return false
  if (hours.test(line)) {
    const parts = line.replace(hours, '').split(' ')
    return parts.filter(word => /^\p{N}+$/u.test(word)).length >= 2 && parts.every(word => timeWords.test(word))
  }
  if (welcomeCard.test(line) && line.split(' ').length <= 7) return true
  return (acknowledgement.test(line) && away.test(line)) || isStoreAutoReply(text)
}

// An assistant reply must never speak as the merchant. Drafts and translations
// are handled by the caller, outside this guard.
export function speakingAsStore(text: string): boolean {
  return /^(?:(?:شكرا (?:لك |لكم )?لتواصلك(?:م)? مع|نشكر(?:ك|كم) على تواصلك(?:م)? مع|مرحبا (?:بك|بكم) في|اهلا (?:بك|بكم) في|نحن في) (?:متجر|محل|مؤسسة|شركة|مطعم|ورشة|صيدلية|مركز)|ساعات (?:العمل لدينا|عملنا)|دوامنا من|thank(?:s| you) for (?:contacting|messaging) |our (?:business|opening|working) hours )/u.test(fold(text))
}
