import type { Evidence } from '../contracts/index.js'

/**
 * Wording checks for cancellation. A model cannot cancel anything, so a reply that says something
 * was cancelled is replaced by the host unless the application proves it. Covers Arabic and English, plus common Hindi, Urdu and
 * Bengali completion forms. It is a backstop over wording, not proof that a phrasing is caught.
 */
const denied = '(?<!(?:ما|لم|لن|لا|هل|لو|إذا|اذا|مو|حال|لما|متى)\\s(?:يتم\\s|تم\\s)?)'
// Words that may sit between an English verb and "cancelled". "not", "never" and the hedges are
// left out on purpose, so a negation or a near miss does not match.
const adverbs =
  '(?:(?!(?:nearly|hardly|barely|only|possibly|likely|reportedly)\\b)(?:\\w+ly|now|already|just|also|been|being)\\s+)*'
const noun = '(?:booking|order|request|appointment|reminder|reservation)s?'
const unless = '(?<!\\b(?:if|when|once|after|no|none of) (?:your |the )?)'
// Things that are cancelled as news, not as the customer's request
const eventAr =
  '(?:مباراة|مباراه|حفلة|حفله|حفل|مهرجان|فعالية|فعاليه|مؤتمر|معرض|مسلسل|مسرحية|بطولة|سباق|ندوة|دراسة|اختبار|دوام)(?![\\p{L}])'
const notEvent = '(?![\\p{L}]*\\s+(?:ال)?' + eventAr + ')'
const requestAr = '(?:ال)?(?:طلب|حجز|موعد|تذكير)'
const cancelledAr = '(?:انلغ[ىي]|تلغى)'
const didAr = `(?<![\\p{L}])${denied}(?:و|ف)?(?:تم|تمت|جرى)\\s+(?:(?:بنجاح|الآن|الان|فعلا|فعليا|للتو|خلاص)\\s+)*(?:عملية\\s+)?`

// Wording that is about the customer whatever the conversation
const done = [
  // Short confirmations and promises to cancel: just as untrue, since nothing here can cancel
  `(?:تمام|أوكي|اوكي|خلاص|أبشر|ابشر)[،,.]?\\s*(?:ملغي|ملغى|انلغ[ىي])`,
  `(?<![\\p{L}])(?:ب[أا]?|سأ|(?:راح|رح|سوف) [أا]?)(?:لغي|كنسل)(?:ه|ها| (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  `\\bi(?:['’]ll| will) cancel\\b`,
  // I / we cancelled or removed
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:[أاإ]لغيت|[أاإ]لغينا|لغيت|لغينا|كنسلت|كنسلنا)(?:ه|ها|هم|ه لك|ها لك| لك)?(?![\\p{L}])`,
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:شلت(?:ه|ها|هم)|(?:شلت|[أا]وقفت) (?:ال)?(?:طلب|حجز|موعد|تذكير)[\\p{L}]*)`,
  // It was cancelled: only the customer's own things, so news about an event is left alone
  `${didAr}[إا]لغاء\\s+(?:ال)?(?:طلب|حجز|موعد|تذكير|خدمة|فني|تنبيه|اشتراك|رابط|اتفاق)${notEvent}[\\p{L}]*`,
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:قمت|قمنا|سأقوم|ساقوم|(?:راح|رح|سوف) [أا]قوم)\\s+(?:بنجاح\\s+)?ب[إا]لغا[ءؤئ]`,
  `(?:طلبك|حجزك|موعدك|تذكيرك)\\s+(?:الآن\\s+)?(?:ملغي|ملغى|انلغ[ىي]|اتلغ[ىي]|التغ[ىي]|تلغى)`,
  `(?<![\\p{L}])${denied}${cancelledAr}\\s+${requestAr}${notEvent}`,
  `\\b(?:i|we)(?:['’]ve| have)?\\s+(?:(?:went|gone) ahead and )?${adverbs}(?:cancell?ed|removed (?:your|the) (?:request|booking|order|reminder|appointment))\\b`,
  `${unless}\\b(?:your |the )?${noun}(?:['’]s|\\s+(?:has|have|had|is|are|was|were|got))\\s+${adverbs}cancell?ed\\b`,
  // "It was cancelled" may be news; "successfully" makes it an action
  `\\bit was\\s+successfully\\s+cancell?ed\\b`,
  `${unless}\\bcancellation (?:(?:is|was|has been) )?${adverbs}(?:confirmed|completed?|done|successful|processed)\\b`,
  // Headline style: "Cancelled.", "Booking successfully cancelled."
  `(?:^|[.!])[^\\p{L}\\n]*(?:(?:your |the )?${noun} (?:(?:successfully|now) )?|(?:successfully|now) )cancell?ed\\s*(?:[.!]|$)`,
  `(?:کینسل|منسوخ) کر (?:دیا|دی)|(?:कैंसल|रद्द) कर (?:दिया|दी)|বাতিল (?:করেছি|করে দিয়েছি)|\\bcancel kar (?:diya|di)\\b`,
]
// A confirmation that names nothing: a claim unless the conversation is about an event
const confirmations = [
  `${didAr}(?:ال[إا]لغاء|[إا]لغا[ءؤئ](?:ه|ها))(?![\\p{L}])`,
  `(?<!\\b(?:if|when|once|after|whether|unless) )\\b(?:it|that|this)(?:['’]s| is| has been)\\s+${adverbs}cancell?ed\\b`,
  `(?:^|[.!])[^\\p{L}\\n]*cancell?ed\\s*(?:[.!]|$)`,
]
// Wording that tells what happened: a claim only if the conversation is about the customer
const narrated = [
  `(?<![\\p{L}])${denied}(?:و|ف)?(?:انلغ(?:ى|ي|ت|وا)|اتلغ[ىيت]|التغ[ىيت]|تلغى|تلغت)(?![\\p{L}])`,
  `${didAr}[إا]لغاء\\s+${requestAr}[\\p{L}]*\\s+(?:ال)?${eventAr}`,
  `(?<![\\p{L}])${denied}${cancelledAr}\\s+${requestAr}[\\p{L}]*\\s+(?:ال)?${eventAr}`,
  `(?<!\\b(?:if|when|once|after|whether|unless) )\\b(?:it (?:was|got|had)|(?:that|this) (?:was|got))\\s+${adverbs}cancell?ed\\b`,
  `\\bthey(?:['’]ve| have)?\\s+${adverbs}cancell?ed (?:it|that)\\b`,
]
const compile = (patterns: string[]) => new RegExp(patterns.join('|').normalize('NFKC'), 'imu')
const claim = compile(done)
const confirmed = compile(confirmations)
const told = compile(narrated)

/** Drops what changes how text looks but not what it says: vowel marks, stretching, formatting. */
export const plain = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069*_~`]/g, '')

// "أُلغي" is "was cancelled" only while the vowel mark is there, so it is read before stripping.
const passive = /(?<![\p{L}\p{M}])(?<!(?:ما|لم|لن|لا|هل)\s)(?:[وف])?[أإ]\u064f\u0644\u0652?\u063a/u

/** A clause that opens with a question word and ends with a question mark asks, it does not tell. */
const question =
  /(^|[.!?؟\n،,؛;—–]\s*)(?:و)?(?:هل|متى|ليش|لماذا|كيف|وش|ايش|إيش|did|do|does|was|were|is|are|has|have|had|when|why|can|could|should|would)(?![\p{L}])[^.!?؟\n،,؛;—–]*[?؟]/giu

const ownRequest = new RegExp(
  [
    `(?<![\\p{L}])(?:و|ف)?(?:ل|ب)?(?:(?:طلب|طلبات|حجز|حجوزات|موعد|مواعيد|تذكير|تذكيرات|اشتراك)(?:ي|ك|نا|كم)|تذكرتي|تذاكري|(?:ال|لل)(?:طلب|حجز|موعد|تذكير))(?![\\p{L}])`,
    `\\b(?:my|our|your)(?: [\\w-]+){0,2}? (?:booking|order|request|appointment|reminder|reservation|ticket)s?\\b`,
    `\\bthe (?:booking|order|request|appointment|reminder|reservation)\\b`,
    // Someone the customer asks us for. «المعرض الفني» is art, not a technician.
    `(?<![\\p{L}])(?<!(?:معرض|مهرجان|حفل|عرض) (?:ال)?)(?:ال|لل)?(?:فني|سباك|كهربائي|مزود|سطحه|سطحة)(?![\\p{L}])`,
    `\\b(?:technician|plumber|electrician|provider)\\b`,
  ].join('|'),
  'iu',
)
const events = new RegExp(
  [
    `(?<![\\p{L}])(?:و|ف)?(?:ب|ل)?(?:ال|لل)?(${eventAr})`,
    `\\b(concert|festival|conference|event|tournament|exhibition|seminar|parade)s?\\b`,
    `\\b(?:the|that|this) (show|match|game|race|class|exam|season|episode)\\b`,
  ].join('|'),
  'giu',
)

export interface CancellationContext {
  message: string
  /** Earlier messages from the customer. */
  history?: string[]
  /** Goals of the needs the customer has open. */
  requests?: string[]
  hasOffers?: boolean
}

// Whether "it" in "it was cancelled" means something of the customer's
function aboutRequest(reply: string, context: CancellationContext, confirms: boolean) {
  const message = plain(context.message)
  if (ownRequest.test(message) || ownRequest.test(reply)) return true
  const requests = context.requests ?? []
  const named = [...`${message}\n${reply}`.matchAll(events)].map((m) =>
    (m[1] ?? m[2] ?? m[3]!).toLowerCase().replace(/[ةه]$/, ''),
  )
  // News about an event, unless the event is what the customer asked us for
  if (named.length)
    return named.some((word) => requests.some((goal) => plain(goal).toLowerCase().includes(word)))
  return (
    confirms ||
    requests.length > 0 ||
    !!context.hasOffers ||
    change.test(message) ||
    (context.history ?? []).some((turn) => ownRequest.test(plain(turn)) || asksToChange(turn))
  )
}

/** Without a context, wording that may be news counts as a claim too. */
export function claimsCancellation(text: string, context?: CancellationContext) {
  const unasked = (value: string) => value.replace(question, '$1')
  const reply = unasked(plain(text))
  if (claim.test(reply)) return true
  const confirms = confirmed.test(reply) || passive.test(unasked(text.normalize('NFKC')))
  if (!confirms && !told.test(reply)) return false
  return !context || aboutRequest(reply, context, confirms)
}

const generic = new Set(
  'طلب حجز موعد اليوم بكره غدا مع the for and today tomorrow booking order request cancelled canceled cancel was'.split(
    ' ',
  ),
)
const words = (text: string) =>
  plain(text)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/^(?:و|ب)?(?:ال|لل)/, ''))
    .filter((word) => word.length > 2 && !generic.has(word))

/**
 * The goals an execution result proves cancelled for this turn, or null. Proof must cover every
 * request the turn cancels; for a question, the message must name exactly the proven request.
 */
export function cancellationProof(
  message: string,
  evidence: readonly Evidence[],
  requests: readonly { id: string; goal: string }[],
  cancelled: readonly string[],
): string[] | null {
  const goals = new Map(requests.map((r) => [r.id, r.goal]))
  const proven = new Map<string, string>()
  for (const e of evidence)
    if (e.kind === 'cancelled' && e.taskId) proven.set(e.taskId, goals.get(e.taskId) ?? e.summary)
  if (cancelled.length)
    return cancelled.every((id) => proven.has(id)) ? cancelled.map((id) => proven.get(id)!) : null
  const all = [...new Map([...goals, ...proven])].map(([id, goal]) => ({ id, words: words(goal) }))
  const asked = words(message)
  const meant = all.filter((request) =>
    request.words.some(
      (word) =>
        asked.includes(word) &&
        all.every((other) => other === request || !other.words.includes(word)),
    ),
  )
  const only = meant.length === 1 ? proven.get(meant[0]!.id) : undefined
  return only ? [only] : null
}

export const confirmedText = (arabic: boolean, goals: string[]) =>
  arabic
    ? 'انلغى فعليًا: ' + goals.map((g) => '«' + g + '»').join('، ') + '.'
    : 'Cancellation confirmed: ' + goals.map((g) => '“' + g + '”').join(', ') + '.'

export const unprovenText = (arabic: boolean) =>
  arabic
    ? 'ما عندي ما يثبت إن الإلغاء تم. للتأكد اكتب «طلباتي» أو «تذكيراتي»، وأي اتفاق مع مزوّد أكّده معه.'
    : 'I have no record that it was cancelled. Type “my quotes” or “my reminders” to check, and confirm any arrangement with the provider.'

const change = new RegExp(
  [
    `(?<![\\p{L}])(?:و|ف)?(?:[أإا]?لغ[يِ]?(?:ه|ها|هم|لي)?|(?:ال)?[إأا]لغاء|كنسل(?:ه|ها|ي)?|شيل(?:ه|ها|ي)?|بط[ّ]?لت|عد[ّ]?ل(?:ه|ها|ي)?|غي[ّ]?ر(?:ها|ي)?(?= ال)|خل(?:ي)?(?:ه|ها|(?= ال)))(?![\\p{L}])`,
    `ما عاد (?:أبي|ابي|أبغى|ابغى|نبي|عايز|بدي)|مو لازم`,
    `\\b(?:cancel|remove|drop|change|forget|instead)\\b|\\bmake (?:it|the)\\b`,
    `(?<![\\p{L}])(?:غي[ّ]?ر|عد[ّ]?ل|بد[ّ]?ل|خل(?:ي)?) (?:ال)?(?:ميزاني[ةه]|موعد|وقت|مدين[ةه]|حي)(?![\\p{L}])`,
    // Urdu, Hindi and Bengali "change it" and "make it …"
    `تبدیل|بدل (?:دو|دیں)|کر (?:دو|دیں)|बदल|कर (?:दो|दें|दीजिए)|বদল|পরিবর্তন|করে (?:দাও|দিন)`,
  ].join('|'),
  'iu',
)

/** The customer seems to be cancelling or changing something already asked for. */
export const asksToChange = (message: string) => change.test(plain(message))
