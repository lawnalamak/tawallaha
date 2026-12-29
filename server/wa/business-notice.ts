import { isStoreAutoReply } from '../intelligence/quality/auto-reply.js'

// A merchant's automatic acknowledgement is not a new request. Inspect the
// message, never the sender's profile. A business number can also be a customer.
const fold = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}ـ]/gu, '')
    .replace(/[إأآ]/gu, 'ا')
    .replace(/[^\p{L}\p{N}؟?]+/gu, ' ')
    .trim()

const hours =
  /^(?:(?:مرحبا|اهلا|السلام عليكم|hello|hi) )?(?:ساعات العمل|اوقات العمل|مواعيد العمل|اوقات الدوام|ساعات الدوام|(?:business|working|opening|office) hours)(?: |$)/u
const timeWords =
  /^(?:\p{N}+|السبت|الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعة|يوميا|كل|يوم|من|حتى|الى|الساعة|صباحا|مساء|ظهرا|ص|م|daily|from|to|until|am|pm|(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/u
const greeting =
  /^(?:(?:مرحبا|اهلا|اهلا وسهلا|السلام عليكم|حياك الله|حياكم الله|يا هلا|hello|hi)(?: (?:ورحمة الله(?: وبركاته)?|بك|بكم))?|مع (?:تحيات|خالص التحية)(?: \p{L}+){0,3}|(?:https?|www)(?: [\p{L}\p{N}]+)*)$/u
// A shop asking how it may serve is still the shop speaking.
const offer =
  /^(?:و)?(?:كيف |بماذا |وش )?(?:نقدر|يمكننا|ممكن) (?:نخدمك|نخدمكم|نساعدك|نساعدكم|خدمتك|مساعدتك|خدمتكم)(?: اليوم)?$|^how (?:can|may) (?:we|i) (?:help|assist|serve)(?: you)?(?: today)?$|^(?:اكتب|ارسل|اترك)(?: لنا)? (?:تفاصيل )?(?:طلبك|استفسارك|رسالتك)(?: او (?:طلبك|استفسارك))?(?: هنا)?$/u
const welcomeCard =
  /^(?:(?:اهلا|مرحبا|اهلا وسهلا|حياك الله|حياكم الله|يا هلا) (?:بك |بكم )?(?:في|لدى) (?:متجر|محل|مؤسسة|شركة|مطعم|صيدلية|ورشة|مركز|عيادة|صالون|مغسلة|فندق|مكتب) |welcome to )/u
// «أهلاً بكم في …» to any named place; its «بكم» is not a price question
const welcomed =
  /^(?:(?:اهلا|مرحبا|اهلا وسهلا|يا هلا) (?:بك|بكم)|(?:حياك|حياكم) الله) (?:في|لدى) (?=\p{L})/u
// Wording a business uses about itself or to its customer, one entry per thing it says.
const outsideHours = 'خارج (?:(?:ساعات|اوقات|مواعيد) )?(?:العمل|الدوام)|we(?: are| re)? (?:currently )?(?:away|closed|unavailable)|outside (?:our )?(?:business|working|opening|office) hours'
const willReply = 'سنرد|سيتم الرد|سيتم التواصل|سنتواصل|نرد عليكم|سيتواصل مع(?:ك|كم)|نعتذر عن تاخر|(?:will|ll) (?:reply|respond|get back)'
const signs = [
  '(?:شكرا|نشكر\\p{L}*)(?: \\p{L}+)?(?: على)? ل?(?:تواصلك|تواصلكم|مراسلتنا|مراسلتك|اتصالك|اتصالكم)|thank(?:s| you) for (?:contacting|messaging|reaching out)',
  '(?:وصلتنا|تم استلام) (?:رسالتك|رسالتكم|طلبك|طلبكم)|(?:we )?(?:have )?received your (?:message|order|request)',
  'تم تاكيد (?:حجزك|حجزكم|طلبك|طلبكم|موعدك|موعدكم)',
  'عزيز(?:نا|ي|تي) العميل|عميلنا العزيز',
  '^ادفع (?:مبلغ )?\\p{N}+ (?:ريال|ريالات|ر س) (?:عبر|من خلال) الرابط (?:لاكمال|لاتمام) (?:التسليم|التوصيل|الشحن)$',
  outsideHours,
  '^(?:و)?(?:سنتابع(?:ه|ها|هما) (?:خلال|اثناء) (?:ساعات )?(?:الدوام|العمل)|يمكنك استخدام الخيارات المتاحة لمتابعة (?:طلبك|طلباتك)(?: واستلام (?:ملفاتك|طلبك))?(?: على مدار الساعة)?)$',
  willReply,
  '(?:باقاتنا|اسعارنا|عروضنا|خدماتنا) (?:تبدا|تشمل|متوفرة|متاحة)',
  '(?:يسعدنا|نسعد) ب?(?:خدمتك|خدمتكم|تواصلك|تواصلكم)|نتمنى (?:لك|لكم) ',
  'تواصلوا (?:على|مع|عبر)|تواصل معنا|اتصل بنا|راسلونا',
  '^رقم (?:مراجعتك|طلبك|التذكرة|المراجعة) ',
  '^(?:ساعات العمل|اوقات العمل|اوقات الدوام|ساعات الدوام|(?:business|working|opening|office) hours) ',
].map((sign) => new RegExp(sign, 'u'))
const request =
  /(?:^| )(?:ابحث|احجز|عندي|تقدر|كم|فيه|هذا|هذه|اشرح|لخص|هل|وشرايك|ابي|ابغى|ابغا|احتاج|اريد|ممكن|دور|دوري|كلم|رتب|ترجم|اكتب لي|ساعدني|وش|كيف|متى|بكم|ليش|عايز|عاوز|داير|بدي|محتاج|عاوزة|بديش|محتاجه|بغيت|عندي طلب|وين|شو|ايش|لخصلي|صيغ|حجزت|طلبي|الغ|الغي|وقف|اوقف|احذف|i need|i want|can you|could you|translate|find|write|when|how|what|summarize|summarise|cancel|stop)(?: |$)/u

// Lines and sentences, keeping the marks inside times, numbers and addresses whole.
const parts = (text: string) =>
  text.split(/[\n!|•*]+|\p{Extended_Pictographic}|\.(?=\s|$)|[،,؛;](?!\p{N})|(?<=[؟?])/u)

/**
 * True only when every line and sentence is a shop's own wording, and together they say at least
 * two things a shop says (or are a short welcome, or opening hours with their times). Anything a
 * person adds under a copied card, and a single phrase a person also uses, stays theirs.
 */
export function businessNotice(text: string): boolean {
  const said = new Set<string>()
  let card = false
  let opening = false
  let greeted = false
  for (const part of parts(text)) {
    const line = fold(part).replace(/[؟?]/gu, '').trim()
    const words = line ? line.split(' ') : []
    if (greeting.test(line) && !/^(?:مع|https?|www)(?: |$)/u.test(line)) greeted = true
    if (!words.length || greeting.test(line) || words.every((word) => timeWords.test(word))) continue
    if (offer.test(line)) {
      said.add('offer')
      continue
    }
    if (/[؟?]/u.test(part) || request.test(line.replace(welcomeCard, '').replace(welcomed, '')))
      return false
    if (
      hours.test(line) &&
      line
        .replace(hours, '')
        .split(' ')
        .every((word) => !word || timeWords.test(word))
    ) {
      opening = true
      continue
    }
    const heard = signs.flatMap((sign) => (sign.test(line) ? [sign.source] : []))
    const welcomes = welcomeCard.test(line) || welcomed.test(line)
    if (words.length > 14 || (!welcomes && !heard.length)) return false
    for (const i of heard) said.add(i)
    if (welcomes) {
      said.add('welcome')
      if (words.length <= 7 && welcomeCard.test(line)) card = true
    }
  }
  // Opening hours alone are a card only with the times in them.
  const times = fold(text)
    .split(' ')
    .filter((word) => /^\p{N}+$/u.test(word)).length
  // A greeting with «we are closed» or «we will reply» is the shop's acknowledgement
  const acknowledged = greeted && (said.has(outsideHours) || said.has(willReply))
  return card || acknowledged || said.size >= 2 || (opening && times >= 2) || isStoreAutoReply(text)
}

/** Text and captions alike: a shop's card can come as a picture or a file. */
export const noticeItem = (item: { type: string; text: string; forwarded?: boolean }) =>
  !item.forwarded &&
  ['text', 'image', 'document'].includes(item.type) && businessNotice(item.text)

// Only use a quoted store card for the current turn. Keep the customer's own lines for follow-ups.
export function customerHistory(text: string): string {
  const lines = text.split(/\r?\n/)
  for (let n = Math.min(lines.length - 1, 12); n > 0; n--) {
    if (businessNotice(lines.slice(0, n).join('\n'))) return lines.slice(n).join('\n').trim()
  }
  return text
}

// An assistant reply must never speak as the merchant. Drafts and translations
// are handled by the caller, outside this guard.
export function speakingAsStore(text: string): boolean {
  return /^(?:(?:شكرا (?:لك |لكم )?لتواصلك(?:م)? مع|نشكر(?:ك|كم) على تواصلك(?:م)? مع|مرحبا (?:بك|بكم) في|اهلا (?:بك|بكم) في|نحن في) (?:متجر|محل|مؤسسة|شركة|مطعم|ورشة|صيدلية|مركز)|ساعات (?:العمل لدينا|عملنا)|دوامنا من|thank(?:s| you) for (?:contacting|messaging) |our (?:business|opening|working) hours )/u.test(
    fold(text),
  )
}

// Accept a single quoted card only when both sides explicitly invited this exchange.
// The prompt and the card must be adjacent in the same sender's room.
export function requestedNotice(history: { role: string; content: string }[]) {
  const [question, answer] = history.slice(-2)
  if (question?.role !== 'user' || answer?.role !== 'assistant') return false
  const intent = /(?:لخص|تلخص|تلخيص|ترجم|تترجم|ترجمة|اشرح|تشرح|summari[sz]e|translate|explain)/u
  const prompt = /(?:ارسل|ابعث|الصق|حط|send|paste|share).{0,38}(?:النص|الرسالة|الرساله|الكلام|الرد|text|message|reply)/u
  return intent.test(fold(question.content)) && prompt.test(fold(answer.content))
}

// A forwarded card only answers an adjacent, explicit question about that card.
// Never prepend it to an unrelated request, a search, or a command.
export function aboutNotice(text: string) {
  const question = fold(text).replace(/[؟?]/gu, '').trim()
  return /^(?:متى (?:يفتحون|يفتحوا|يقفلون|يسكرون|دوامهم|يردون)|(?:وش|ايش|شنو|شو|ايه) (?:دوامهم|ساعات العمل|يقصدون|يعني كلامهم)|الساعة كم (?:يفتحون|يقفلون)|(?:لخص|ترجم|اشرح)(?:ها| لي)?(?: الرسالة| الرساله| النص| كلامهم| الرد)?|when (?:do|will) they (?:open|close|reply)|what are their (?:opening )?hours|(?:summari[sz]e|explain|translate)(?: it| this| the message)?)$/u.test(question)
}
