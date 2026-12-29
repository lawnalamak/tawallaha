import { plain } from './cancellation.js'

/**
 * Wording checks for actions outside the chat. Nothing the model writes contacts, sends, books or
 * pays, and nothing runs after a reply, so wording that says someone was contacted or booked, will
 * be, or is on the way, or that the assistant will search and come back, is replaced by the host.
 * Covers Arabic dialects and English, with a few Urdu, Hindi and Bengali forms. It is a backstop
 * over wording, not proof a phrasing is caught.
 */
const denied = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|مو|مش|مب|ماني|متى|لما|حال)\\s+)'
const start = `(?<![\\p{L}])${denied}(?:و|ف)*`
const who = '(?:ال)?(?:فني|سباك|كهربائي|مزود|مندوب|عامل|محل|سطح[ةه])'
const unless = '(?<!\\b(?:if|when|once|after|whether|unless) (?:your |the )?)'
const adverbs = '(?:(?:already|now|just|also|successfully)\\s+)*'

// "I will": the future marker of each dialect, then an optional first-person prefix.
const soon =
  '(?:(?:ب|ه|ح|حن|حا|ها|(?:راح|رح|سوف|لح)\\s+|س(?=[أان]))[أان]?|(?:خليني|خلني|دعني)\\s+[أا])'
const them =
  '(?:ليهم|عليهن|معن|معاهم|معهم|معه|معاه|وياهم|وياه|على|عليهم|عليه|عليها|فيهم|فيه|بهم|بيهم)'
const toThem = '(?:(?:ه|ها)?\\s?(?:ل(?:هم|ه|يهم|يه)(?![\\p{L}])|لل\\p{L}+))'
const toYou = '(?:\\s?(?:لك|لكم|ليك|ليكم|إلك|الك))'
// "Send me the city and I'll search" offers the next step; it promises nothing by itself.
const unlessAsked =
  '(?<!(?<![\\p{L}])(?:عطني|[أا]عطني|[أا]رسل|ارسلي|ابعت|ابعتلي|قل|قلي|قول|قولي|حدد|حددي|اكتب|اكتبي|[إا]ذا|لو|بعد ما|بعدما)(?![\\p{L}])[^.!?؟\\n]*)' +
  '(?<!\\b(?:send|tell|give|share|let me know|if|once|when)\\b[^.!?\\n]*)'
const unlessLater =
  '(?![^.!?؟\\n]*(?:(?:[إا]ذا|لو|بعد ما|بعدما|متى ما)\\s|\\b(?:if|once|when|after) you\\b))'

const promises = [
  // I will contact, tell, send or book
  `${start}${soon}(?:كلم|راسل)(?:هم|ه|ها|هن)?${toYou}?(?![\\p{L}])`,
  `${start}${soon}(?:تواصل|تصل)\\s+(?:${them}|مع)(?![\\p{L}])`,
  `${start}${soon}(?:حكي\\s+(?:${them}|مع\\s+${who})|حاكي(?:هم|ه)|رن\\s+(?:على|عليهم|عليه|لهم|له))(?![\\p{L}])`,
  `${start}${soon}(?:بعت|بعث|رسل|دز|ودّي|ودي)${toThem}`,
  `${start}${soon}(?:بلغ|خبر)(?:هم(?![\\p{L}])|\\s+${who})`,
  `${start}${soon}حجز(?:ه|ها)?${toYou}(?![\\p{L}])`,
  `${start}(?:(?:راح|رح|سوف)\\s+|س)[أا]ذكرك(?![\\p{L}])`,
  `${start}[بهح][أا]?ذكرك\\s+(?:قبل|بعد|بكرة|بكره|الساعة|يوم|وقت|في الموعد|بالموعد)`,
  // I will search or come back later
  `${unlessAsked}${start}${soon}(?:رجع${toYou}|عاود${toYou}|فتش${toYou}|دور(?:${toYou}|\\s+(?:على|عن))|شوف${toYou}|بحث(?:${toYou}|\\s+عن)|شيك${toYou}|رد\\s+(?:عليك|لك|ليك))(?![\\p{L}])${unlessLater}`,
  `${start}(?:خليني|خلني|دعني)\\s+[أا](?:دور|بحث|شيك|ت[أا]كد)(?![\\p{L}])`,
  `${start}جاري?\\s+(?:ال)?(?:بحث|تواصل|[إا]رسال|ت[أا]كد|تحقق|حجز|تنسيق|متابعة)(?![\\p{L}])`,
  `${start}(?:قاعد|قاعدة|عم)\\s+ب?[أا]?(?:دور|بحث|شيك|كلم|تواصل|شوف)`,
  `${start}(?:ثواني|ثانية|لحظة|لحظات|دقيقة|دقايق)\\s+[أا](?:شيك|دور|بحث|شوف|ت[أا]كد)`,
  `\\bI(?:['’]ll| will|(?:['’]m| am) going to)\\s+(?:now\\s+)?(?:contact|call|message(?!\\s+you\\b)|book|schedule|reserve|notify|remind|reach out to|(?:send|text|forward)\\s+(?:(?:it|this|that|your \\w+)\\s+)?(?:to\\s+)?(?:them|him|her|the (?:shop|provider|technician)))\\b`,
  `\\blet me (?:contact|call|message(?!\\s+you\\b)|book|reach out)\\b`,
  `${unlessAsked}\\bI(?:['’]ll| will)\\s+(?:now\\s+)?(?:search|look|check|find|get back to you|come back to you|follow up)\\b${unlessLater}`,
  `\\bI(?:['’]m| am)\\s+(?:now\\s+)?(?:contacting|calling|messaging|booking|reaching out|searching|checking|looking)\\b`,
  `\\b(?:searching|checking) (?:now|for you)\\b`,
  'رابطہ کروں گ[اا]|رابطہ کروں گی|संपर्क कर(?:ूंगा|ूंगी|ूँगा|ूँगी)|যোগাযোগ কর(?:ব|বো)(?![\\p{L}\\p{M}])',
]

// Saying another party has it, answered or agreed needs the application's evidence, not the model.
const reports = [
  `${start}(?:وصلت|وصلنا|حولت|حولنا|رفعت|رفعنا|وجهت|وجهنا|قدمت|قدمنا)\\s+(?:طلبك|رسالتك|التفاصيل)(?![\\p{L}])`,
  `${start}(?:اتواصلت|اتصلت|اتفقنا|اتفقت|تفاهمت|اتكلمت|تكلمت|تواصلنا|دقيت|دقينا|تواصلت)\\s+(?:${them}|مع|على)(?![\\p{L}])`,
  `${start}(?:كلم|راسل|وصل|بعت|بعث|بلغ|اتصل|حجز)(?:ت|نا)(?:لهم|ليهم|له|ليه|ليك|ليكم|لكم|هن|ن)(?![\\p{L}])`,
  `${start}(?:ردوا|ردو|رد|وافقوا|وافقو|وافق|أكدوا|اكدوا)\\s+(?:علي|علينا|لي|لنا|على طلبك)(?![\\p{L}])`,
  `${start}${soon}(?:تواصل|تصل|اتصل|تفق|نسق|دق|راجع|تابع)\\s+(?:${them}|مع|على|الطلب)(?![\\p{L}])`,
  `${start}${soon}(?:بعت|بعث|رسل|قدم|رفع|حول|مرر|وجه|ودّي|ودي)\\s+(?:طلبك|التفاصيل|رسالتك|الطلب)(?![\\p{L}])`,
  `${start}${who}\\s+(?:متجه|طالع|متحرك|طلع|تحرك|وصل|حيجيك|راح يوصلك|بيوصلك)(?![\\p{L}])`,
  `${start}(?:ح|حا|ه|ها|رح |راح |س)[يت](?:كلم|راسل|تواصل|تصل|رن)(?:ك|ونك|وك|وا|و|ون)?\\s+(?:معك|معاك|فيك|بك|عليك|ليك|قريب|هسي|الآن)(?![\\p{L}])`,
  `${start}(?:وصلهم|وصلتهم)\\s+(?:طلبك|رسالتك|الطلب|التفاصيل)`,
  `${start}(?:استلم|استلموا)\\s+(?:${who}\\s+)?(?:طلبك|رسالتك)`,
  `${start}${who}\\s+استلم\\s+(?:طلبك|رسالتك)`,
  `${start}(?:${who}\\s+(?:رد|وافق|[أا]كد)|ردوا|وافقوا|[أا]كدوا)\\s+(?:علينا|علي)(?![\\p{L}])`,
  `${start}${who}\\s+(?:ب|(?:راح|رح|سوف)\\s+)[يت]جي(?:ك|كم)(?![\\p{L}])`,
  `${start}(?:ننتظر|بانتظار|في انتظار)\\s+ردهم`,
  // Past forms beyond the ones below, mostly dialects that attach the person
  `${start}(?:بعت|بعتت|بعتنا|بعثت|[أا]?رسلت|[أا]?رسلنا)${toThem}`,
  `${start}(?:خبرت|خبرنا)(?:هم)?\\s+(?:[إأا]نك|بطلبك|بالطلب|بموعدك)`,
  `${start}(?:بلغتهم|بلغناهم|(?:بلغت|بلغنا|خبرت|خبرنا)\\s+${who})(?![\\p{L}])`,
  `${start}(?:نسقت|نسقنا)\\s+مع(?![\\p{L}])`,
  `${start}(?:حكيت|حكينا)\\s+(?:${them}|مع\\s+${who})(?![\\p{L}])`,
  `${start}(?:رنيت|رنينا)\\s+(?:على|عليهم|عليه|لهم|له)(?![\\p{L}])`,
  `${start}(?:حجزت|حجزنا|كلمت|كلمنا|تواصلت)(?:لك|لكم)(?![\\p{L}])`,
  `\\b(?:shop|provider|technician|plumber|electrician|store|company) (?:has )?received your\\b`,
  `\\byour (?:request|message) (?:has )?reached (?:the|a)\\b`,
  `${unless}\\b(?:reminder|booking) (?:is |has been )?(?:set|confirmed)\\b`,
  'بک کر دیا|بھیج دیا|बुक कर दिया|भेज दिया|বুক করেছি|পাঠিয়ে দিয়েছি',
]

// Things said as done, or a party said to be waiting, in wordings the lists above do not reach.
const shop = `(?:ال)?(?:فني|سباك|كهربائي|مزود|مندوب|عامل|محل|سطح[ةه]|ورشة|شركة|مطعم|صالون|عيادة)`
const forYou = '(?:\\s?(?:لك|لكم|ليك|ليكم))'
const theirs = '(?:الطلب|طلبك|التفاصيل|تفاصيلك|رقمك|بياناتك|عنوانك)'
const arranged = '(?:ثبتت|ثبتنا|ضبطت|ضبطنا|رتبت|حددت|حددنا|سويت|سوينا|عملت|عملنا|خذيت|[أا]خذت)'
const done = [
  // A booking or appointment made; a "request" only when made for the customer
  `${start}${arranged}(?:${forYou}\\s+(?:ال)?(?:طلبك?|حجزك?|موعدك?)|\\s+(?:ال)?(?:حجزك?|موعدك?))(?![\\p{L}])`,
  `${start}(?:سجلت|سجلنا|دونت|حطيت|نزلت)(?:ك|${forYou}?\\s+(?:الطلب|طلبك|موعدك|حجزك|اسمك|رقمك))\\s+(?:عندهم|لهم|ليهم|لديهم|(?:عند|لدى)\\s+${shop})(?![\\p{L}])`,
  // The customer's details handed to someone
  `${start}(?:عطيت|عطينا|[أا]عطيت|[أا]ديت|زودت|زودنا)(?:(?:هم|ه)|\\s+${shop})\\s+${theirs}(?![\\p{L}])`,
  `${start}(?:وديت|ودينا|حولت|حولنا|بعت|بعتت|بعثت|دزيت|مررت)${forYou}?\\s+${theirs}\\s+(?:لل\\p{L}+|لهم|ليهم|(?:إلى|الى|على)\\s+${shop})(?![\\p{L}])`,
  `${start}(?:${shop}|هم)\\s+(?:(?:الآن|الان)\\s+)?(?:مستني(?:ك|كم|نك)|منتظر(?:ك|كم|ينك)|بانتظارك|في انتظارك|ب?ينتظر(?:ك|ونك)|ناطر(?:ك|ينك))(?![\\p{L}])`,
  `\\b(?:i|we)(?:['’]ve| have)?\\s+${adverbs}(?:reached out|got in touch|(?:spoken|spoke|talked) (?:to|with)|emailed|texted|phoned|(?:placed|submitted|lodged) (?:your|the) (?:order|request|booking))\\b`,
  `\\b(?:they|the (?:shop|provider|technician|plumber|electrician))(?:['’]re| are| is) (?:now )?(?:expecting|waiting for) you\\b`,
  '(?:कॉल|बुक|बुकिंग|संपर्क) कर (?:दिया|दी|दिए|लिया|ली)',
  'بکنگ کر (?:دی|دیا|لی)|بک کر دی|(?:رابطہ|کال) کر (?:لیا|دیا)',
  'বুকিং (?:করে )?(?:দিয়েছি|করেছি)|(?:যোগাযোগ|কল) করেছি',
]

const claim = new RegExp(
  [
    ...promises,
    ...reports,
    ...done,
    // I / we did it
    `${start}(?:حجزت|حجزنا|كلمت|كلمنا|كلمتهم|كلمناهم|تواصلت|تواصلنا|اتصلت|اتصلنا|راسلت|راسلنا|راسلتهم|راسلناهم|[أا]?رسلت|[أا]?رسلنا|دفعت|دفعنا|جدولت|جدولنا|[أا]كدنا|[أا]كدت لك|رتبت لك|رتبنا)(?:ه|ها|هم| لك|ه لك|ها لك)?(?![\\p{L}])`,
    // It was done
    `${start}(?:تم|تمت|جرى)\\s+(?:(?:بنجاح|الآن|الان|فعلا|خلاص)\\s+)*(?:عملية\\s+)?(?:ال)?(?:حجز|[إا]رسال|ت[أا]كيد|تواصل|اتصال|دفع|جدولة|تبليغ|[إا]بلاغ|تنسيق|حفظ|تذكير)`,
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
  /(^|[.!?؟\n،,؛;—–]\s*)(?:و)?(?:(?:هل|متى|وش|ايش|إيش|did|do|does|was|is|are|has|have|when|can|could|should|would)(?![\p{L}])|(?=(?:حجزت|كلمت|تواصلت|راسلت|[أا]رسلت|دفعت|ضبطت|حددت|رتبت|ثبتت|سويت|سجلت|عطيت|بعت|وديت)(?![\p{L}])))[^.!?؟\n،,؛;—–]*[?؟]/giu

// Words inside quotes are a draft for the customer to send, not something the assistant did.
const draft = /«[^»]*»|“[^”]*”|"[^"\n]*"/g

export const claimsAction = (text: string) =>
  claim.test(plain(text).replace(draft, ' ').replace(asked, '$1'))

export const noActionText = (arabic: boolean) =>
  arabic
    ? 'ما تواصلت مع أي جهة وما حجزت شي. اكتب «طلباتي» لمتابعة طلبك وعروضه.'
    : 'I have not contacted or booked anyone. Type “My quotes” to check your request.'
