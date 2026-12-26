/**
 * Wording checks for cancellation. A model cannot cancel anything, so a reply that says something
 * was cancelled is replaced by the host. Covers Arabic and English, plus common Hindi, Urdu and
 * Bengali completion forms. It is a backstop over wording, not proof that a phrasing is caught.
 */
const denied = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|مو|حال|لما|متى)\\s(?:يتم\\s|تم\\s)?)'
const done = [
  // Short confirmations and promises to cancel: just as untrue, since nothing here can cancel
  `(?:تمام|أوكي|اوكي|خلاص|أبشر|ابشر)[،,.]?\\s*(?:ملغي|ملغى|انلغ[ىي])`,
  `(?<![\\p{L}])(?:ب[أا]?|سأ|(?:راح|رح|سوف) [أا]?)(?:لغي|كنسل)(?:ه|ها| (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  `\\bi(?:['’]ll| will) cancel\\b`,
  // I / we cancelled or removed
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:[أاإ]لغيت|[أاإ]لغينا|لغيت|لغينا|كنسلت|كنسلنا)(?:ه|ها|هم|ه لك|ها لك| لك)?(?![\\p{L}])`,
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:شلت(?:ه|ها|هم)|(?:شلت|[أا]وقفت) (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  // It was cancelled: only the customer's own things, so news about an event is left alone
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:تم|تمت|جرى)\\s+(?:ال[إا]لغاء|[إا]لغا[ءؤئ](?:ه|ها)(?![\\p{L}])|[إا]لغاء\\s+(?:ال)?(?:طلب|حجز|موعد|تذكير|خدمة|فني|تنبيه|اشتراك|رابط|اتفاق)[\\p{L}]*)`,
  `(?:طلبك|حجزك|موعدك|تذكيرك)\\s+(?:الآن\\s+)?(?:ملغي|ملغى|انلغ[ىي]|تلغ[ىي])`,
  `(?<![\\p{L}])${denied}(?:انلغ[ىي]|تلغ[ىي])\\s+(?:ال)?(?:طلب|حجز|موعد|تذكير)`,
  `\\b(?:i|we)(?:['’]ve| have)?(?: just| already| now| successfully)? (?:cancell?ed|removed (?:your|the) (?:request|booking|order|reminder|appointment))\\b`,
  `(?<!\\b(?:if|when|once|after) (?:your |the )?)\\b(?:your |the )?(?:booking|order|request|appointment|reminder|reservation) (?:has been|have been|is|was) (?:now )?cancell?ed\\b`,
  `\\bit(?:['’]s| is| has been) (?:now )?cancell?ed\\b|^\\s*cancell?ed\\s*[.!]|\\bcancellation (?:is )?(?:confirmed|complete|done)\\b`,
  `(?:کینسل|منسوخ) کر (?:دیا|دی)|(?:कैंसल|रद्द) कर (?:दिया|दी)|বাতিল (?:করেছি|করে দিয়েছি)|\\bcancel kar (?:diya|di)\\b`,
]
const claim = new RegExp(done.join('|'), 'imu')

export const claimsCancellation = (text: string) => claim.test(text.normalize('NFC'))

const change = new RegExp(
  [
    `(?<![\\p{L}])(?:و|ف)?(?:[أإا]?لغ[يِ]?(?:ه|ها|هم|لي)?|(?:ال)?[إأا]لغاء|كنسل(?:ه|ها|ي)?|شيل(?:ه|ها|ي)?|بط[ّ]?لت|عد[ّ]?ل(?:ه|ها|ي)?|غي[ّ]?ر(?:ها|ي)?(?= ال)|خل(?:ي)?(?:ه|ها|(?= ال)))(?![\\p{L}])`,
    `ما عاد (?:أبي|ابي|أبغى|ابغى|نبي|عايز|بدي)|مو لازم`,
    `\\b(?:cancel|remove|drop|change|forget|instead)\\b|\\bmake (?:it|the)\\b`,
  ].join('|'),
  'iu',
)

/** The customer seems to be cancelling or changing something already asked for. */
export const asksToChange = (message: string) => change.test(message.normalize('NFC'))
