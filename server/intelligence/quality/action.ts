import { plain } from './cancellation.js'

/**
 * Wording checks for actions outside the chat. Nothing the model writes contacts, sends, books or
 * pays, so a reply that says someone was contacted or booked, or is on the way, is replaced by the
 * host. Covers Arabic and English. It is a backstop over wording, not proof a phrasing is caught.
 */
const denied = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|مو|متى|لما|حال)\\s+)'
const start = `(?<![\\p{L}])${denied}(?:و|ف)*`
const who = '(?:ال)?(?:فني|سباك|كهربائي|مزود|مندوب|عامل|محل|سطح[ةه])'
const unless = '(?<!\\b(?:if|when|once|after|whether|unless) (?:your |the )?)'
const adverbs = '(?:(?:already|now|just|also|successfully)\\s+)*'

const claim = new RegExp(
  [
    // I / we did it
    `${start}(?:حجزت|حجزنا|كلمت|كلمنا|كلمتهم|كلمناهم|تواصلت|تواصلنا|اتصلت|اتصلنا|راسلت|راسلنا|راسلتهم|راسلناهم|[أا]?رسلت|[أا]?رسلنا|دفعت|دفعنا|جدولت|جدولنا|[أا]كدنا|[أا]كدت لك|رتبت لك|رتبنا)(?:ه|ها|هم| لك|ه لك|ها لك)?(?![\\p{L}])`,
    // It was done
    `${start}(?:تم|تمت|جرى)\\s+(?:(?:بنجاح|الآن|الان|فعلا|خلاص)\\s+)*(?:عملية\\s+)?(?:ال)?(?:حجز|[إا]رسال|ت[أا]كيد|تواصل|اتصال|دفع|جدولة|تبليغ|[إا]بلاغ|تنسيق)`,
    // The customer's request or appointment is in someone's hands
    `${start}(?:الموعد|موعدك|حجزك|طلبك)\\s+(?:(?:الآن|الان)\\s+)?(?:محجوز|مؤكد|مت[أا]كد|انرسل|وصلهم)`,
    `${start}وصل\\s+طلبك\\s+(?:لل|إلى |الى |ل${who})`,
    // Someone is going to call or is coming
    `${start}(?:ب|س|(?:راح|رح|سوف)\\s+)[يت](?:تواصل|تصل)(?:ون|وا|و)?\\s+(?:معك|معاك|فيك|بك|عليك)`,
    `${start}(?:ب|(?:راح|رح|سوف)\\s+)[يت]جي(?:ك|كم)\\s+${who}`,
    `${start}${who}\\s+(?:(?:الآن|الان)\\s+)?(?:في الطريق|بالطريق|بالدرب|جاي[ك]?)(?![\\p{L}])`,
    `\\b(?:i|we)(?:['’]ve| have)?\\s+${adverbs}(?:contacted|called|messaged|sent|booked|scheduled|paid|reserved|confirmed|arranged|notified|forwarded)\\b`,
    `${unless}\\b(?:appointment|booking|reservation|visit|request|order|provider|shop|technician)\\s+(?:has been|have been|is|was)\\s+${adverbs}(?:booked|confirmed|contacted|sent|scheduled|reserved|arranged|notified)\\b`,
    `\\b(?:a|the|your) (?:technician|plumber|electrician|provider|shop) (?:will|is going to) (?:call|contact|visit|message) you\\b`,
    `\\b(?:technician|plumber|electrician|provider) is on (?:the|their|his) way\\b`,
  ]
    .join('|')
    .normalize('NFKC'),
  'imu',
)

/** A question asks about an action, it does not report one. */
const asked =
  /(^|[.!?؟\n،,؛;—–]\s*)(?:و)?(?:(?:هل|متى|وش|ايش|إيش|did|do|does|was|is|are|has|have|when|can|could|should|would)(?![\p{L}])|(?=(?:حجزت|كلمت|تواصلت|راسلت|[أا]رسلت|دفعت)(?![\p{L}])))[^.!?؟\n،,؛;—–]*[?؟]/giu

export const claimsAction = (text: string) => claim.test(plain(text).replace(asked, '$1'))

export const noActionText = (arabic: boolean) =>
  arabic
    ? 'ما تواصلت مع أي جهة وما حجزت شي. اكتب «طلباتي» لمتابعة طلبك وعروضه.'
    : 'I have not contacted or booked anyone. Type “My quotes” to check your request.'
