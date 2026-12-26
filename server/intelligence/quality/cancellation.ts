/**
 * Wording checks for cancellation. A model cannot cancel anything, so a reply that says something
 * was cancelled is replaced by the host. Covers Arabic and English, plus common Hindi, Urdu and
 * Bengali completion forms. It is a backstop over wording, not proof that a phrasing is caught.
 */
const denied = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|مو|حال|لما|متى)\\s(?:يتم\\s|تم\\s)?)'
// Words that may sit between an English verb and "cancelled". "not", "never" and the hedges are
// left out on purpose, so a negation or a near miss does not match.
const adverbs =
  '(?:(?!(?:nearly|hardly|barely|only|possibly|likely|reportedly)\\b)(?:\\w+ly|now|already|just|also|been|being)\\s+)*'
const noun = '(?:booking|order|request|appointment|reminder|reservation)s?'
const unless = '(?<!\\b(?:if|when|once|after|no|none of) (?:your |the )?)'
const done = [
  // Short confirmations and promises to cancel: just as untrue, since nothing here can cancel
  `(?:تمام|أوكي|اوكي|خلاص|أبشر|ابشر)[،,.]?\\s*(?:ملغي|ملغى|انلغ[ىي])`,
  `(?<![\\p{L}])(?:ب[أا]?|سأ|(?:راح|رح|سوف) [أا]?)(?:لغي|كنسل)(?:ه|ها| (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  `\\bi(?:['’]ll| will) cancel\\b`,
  // I / we cancelled or removed
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:[أاإ]لغيت|[أاإ]لغينا|لغيت|لغينا|كنسلت|كنسلنا)(?:ه|ها|هم|ه لك|ها لك| لك)?(?![\\p{L}])`,
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:شلت(?:ه|ها|هم)|(?:شلت|[أا]وقفت) (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  // It was cancelled: only the customer's own things, so news about an event is left alone
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:تم|تمت|جرى)\\s+(?:(?:بنجاح|الآن|الان|فعلا|فعليا|للتو|خلاص)\\s+)*(?:عملية\\s+)?(?:ال[إا]لغاء|[إا]لغا[ءؤئ](?:ه|ها)(?![\\p{L}])|[إا]لغاء\\s+(?:ال)?(?:طلب|حجز|موعد|تذكير|خدمة|فني|تنبيه|اشتراك|رابط|اتفاق)[\\p{L}]*)`,
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:قمت|قمنا|سأقوم|ساقوم|(?:راح|رح|سوف) [أا]قوم)\\s+(?:بنجاح\\s+)?ب[إا]لغا[ءؤئ]`,
  `(?:طلبك|حجزك|موعدك|تذكيرك)\\s+(?:الآن\\s+)?(?:ملغي|ملغى|انلغ[ىي]|اتلغ[ىي]|التغ[ىي]|تلغ[ىي])`,
  `(?<![\\p{L}])${denied}(?:انلغ[ىي]|تلغ[ىي])\\s+(?:ال)?(?:طلب|حجز|موعد|تذكير)`,
  `\\b(?:i|we)(?:['’]ve| have)?\\s+(?:(?:went|gone) ahead and )?${adverbs}(?:cancell?ed|removed (?:your|the) (?:request|booking|order|reminder|appointment))\\b`,
  `${unless}\\b(?:your |the )?${noun}(?:['’]s|\\s+(?:has|have|had|is|are|was|were|got))\\s+${adverbs}cancell?ed\\b`,
  `\\bit(?:['’]s| is| has)\\s+${adverbs}cancell?ed\\b`,
  // "It was cancelled" alone may be news about an event; "successfully" makes it our action
  `\\bit was\\s+successfully\\s+cancell?ed\\b`,
  `${unless}\\bcancellation (?:(?:is|was|has been) )?${adverbs}(?:confirmed|completed?|done|successful|processed)\\b`,
  // Headline style: "Cancelled.", "Booking successfully cancelled."
  `(?:^|[.!])[^\\p{L}\\n]*(?:(?:your |the )?${noun} (?:(?:successfully|now) )?|(?:successfully|now) )?cancell?ed\\s*(?:[.!]|$)`,
  `(?:کینسل|منسوخ) کر (?:دیا|دی)|(?:कैंसल|रद्द) कर (?:दिया|दी)|বাতিল (?:করেছি|করে দিয়েছি)|\\bcancel kar (?:diya|di)\\b`,
]
const claim = new RegExp(done.join('|').normalize('NFKC'), 'imu')

/** Drops what changes how text looks but not what it says: vowel marks, stretching, formatting. */
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069*_~`]/g, '')

// "أُلغي" is "was cancelled" only while the vowel mark is there, so it is read before stripping.
const passive = /(?<![\p{L}\p{M}])(?<!(?:ما|لم|لن|لا|هل)\s)(?:[وف])?[أإ]\u064f\u0644\u0652?\u063a/u

/** A clause that opens with a question word and ends with a question mark asks, it does not tell. */
const question =
  /(^|[.!?؟\n،,؛;—–]\s*)(?:و)?(?:هل|متى|ليش|لماذا|كيف|وش|ايش|إيش|did|do|does|was|were|is|are|has|have|had|when|why|can|could|should|would)(?![\p{L}])[^.!?؟\n،,؛;—–]*[?؟]/giu

export function claimsCancellation(text: string) {
  const told = (value: string) => value.replace(question, '$1')
  return passive.test(told(text.normalize('NFKC'))) || claim.test(told(plain(text)))
}

const change = new RegExp(
  [
    `(?<![\\p{L}])(?:و|ف)?(?:[أإا]?لغ[يِ]?(?:ه|ها|هم|لي)?|(?:ال)?[إأا]لغاء|كنسل(?:ه|ها|ي)?|شيل(?:ه|ها|ي)?|بط[ّ]?لت|عد[ّ]?ل(?:ه|ها|ي)?|غي[ّ]?ر(?:ها|ي)?(?= ال)|خل(?:ي)?(?:ه|ها|(?= ال)))(?![\\p{L}])`,
    `ما عاد (?:أبي|ابي|أبغى|ابغى|نبي|عايز|بدي)|مو لازم`,
    `\\b(?:cancel|remove|drop|change|forget|instead)\\b|\\bmake (?:it|the)\\b`,
  ].join('|'),
  'iu',
)

/** The customer seems to be cancelling or changing something already asked for. */
export const asksToChange = (message: string) => change.test(plain(message))
