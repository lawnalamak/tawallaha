import { categories, type Category, type Draft, type Intake } from '../shared/model.js'

const signs: Record<Category, RegExp> = {
  ac: /مكيف|تكييف|سبليت|سبيليت|سبلت|تبريد/,
  print: /طباع|اطبع|مطبعة|مطبعه|طبع لي|ملازم|ملزمة|كروت|بروشور|كرتون|نسخ/,
  tow: /سطح[هة]|ونش|سحب (?:ال)?سيار|سيارت[يها]* (?:تعطل|عطل|خرب|واقف|ما تشتغل)|تعطلت سيارت|تعطل(?:ت)? (?:ال)?سيار/,
}

const district =
  /الفناتير|الحويلات|الدفي|الدانة|الدانه|المطرفية|المطرفيه|جلمودة|جلموده|الجبيل الصناعية|الجبيل البلد|الجبيل|الشاطئ|الفيحاء|طيبة|طيبه|الواحة|الواحه|الصفاة|الصفا|الخليج|اليرموك|الأندلس|الاندلس|النخيل|التحلية|التحليه|السلام(?! عليكم|[هة])|الندى/
const timePattern =
  /(?:بعد بكرة|بعد بكره|بكر[هة]|غدا|اليوم|الليلة|الليله|الحين|الان(?![ء-ي])|في اي وقت|اي وقت|اقرب وقت|هذا الاسبوع|(?:يوم )?(?:الاحد|الاثنين|الثلاثاء|الاربعاء|الخميس|الجمعة|السبت))(?:\s+(?:(?:بعد|قبل) )?(?:العصر|العشاء|المغرب|الظهر|الفجر|الصبح|الصباح|المساء|صباحا?|مساء|الساعة \d{1,2}(?::\d{2})?))?|(?:بعد|قبل) (?:العصر|المغرب|العشاء|الفجر|الظهر)|الساعة \d{1,2}(?::\d{2})?/
const acType = /سبليت|اسبليت|سبلت|سبيليت|شباك|مركزي|دولابي|كاسيت|صحراوي|مخفي|ما اعرف نوعه/
const printQuantity =
  /(?<![a-z\d.,-])[1-9]\d*\s*(?:الف )?(?:نسخ[هة]?|صور[هة]?|كتاب|كرتون|كروت|كرت|بروشور|ورق[هة]?|ملزم[هة]?|ملصق|بطاق[هة]?|دفتر|حبة)|نسختين|نسخ[هة] واحد[هة]/i
const destination =
  /(?:^|[\s،,])(?:الى|الي|لحي|لـ|الوجه[هة])\s+(?:حي )?([\u0621-\u064A]{2,}(?: (?:الصناعية|البلد))?)/
const money =
  /(?:ميزانيتي|ميزاني[هة]|بحد اقصى|حدي|سقفي|ما يتعدى|بحدود)\s*[:=]?\s*(\d+(?:[.٫]\d{1,2})?)\s*(?:ريال|ر\.س)?|(\d+(?:[.٫]\d{1,2})?)\s*(?:ريال|ر\.س)/
const choices = /\d+\s*(?:او|ولا|\/)\s*\d+/

function plain(text: string) {
  return text
    .normalize('NFKC')
    .replace(/[\p{Cf}\u064B-\u065F\u0640]/gu, '')
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) % 16))
    .replace(/\s+/g, ' ')
    .trim()
}

function normalized(text: string) {
  return plain(text).replace(/[أإآٱ]/g, 'ا')
}

export function hideContact(text: string) {
  return plain(text)
    .replace(/(?:https?:\/\/|www\.|wa\.me\/|maps\.)\S+|\S+@\S+/gi, ' ')
    .replace(/[-+]?\d{1,2}\.\d{4,}\s*[,، ]\s*[-+]?\d{1,3}\.\d{4,}/g, ' ')
    .replace(/(?:(?:رقمي|جوال[ي]?|للتواصل|هاتف[ي]?)\s*[:=]?\s*)?\+?(?:\d[\s().,،–‑-]*){6,}\d/g, ' ')
    .replace(
      /(?:اسمي|عنواني|شارع|شقة|شقه|عمارة|عماره|منزل|البيت رقم|الموقع الدقيق|رقم المبنى)(?:\s*[:=]\s*|\s+)[^،,؛.]+/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
}

/** Additional guard for editable fields. Chat extraction below uses only recognized facts. */
export function sanitizeText(text: string) {
  return hideContact(text)
    .replace(/(?:ميزانيتي|ميزاني[هة]|بحد [اأ]قصى|حدي|سقفي|ما يتعدى|بحدود)(?=[\s:=\d])[^،,؛]+/g, ' ')
    .replace(/\d+(?:[.٫]\d+)?\s*(?:ريال|ر\.س)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[،,؛. ]+|[،,؛. ]+$/g, '')
}

function dangerIn(text: string) {
  const input = normalized(text).replace(
    /(?:ما فيه|مافي|بدون|لا يوجد|لا توجد) (?:خطر|اصابات|اصابة|حريق)/g,
    '',
  )
  return /حريق|تحترق|تشتعل|اشتعل|دخان|تسرب غاز|نزيف|مصاب|اصاب[هة]|اصابات|اسعاف|فاقد الوعي|اختناق|خطر|(?:مو|غير|ماني|لست|مش|مب|موش) (?:بمكان |في مكان |ب)?امن|ماني بامان|مو بامان|وسط (?:الطريق|الشارع)|حادث|طوارئ/.test(
    input,
  )
}

// Resolve relative days when the customer says them, not again on approval.
function slot(input: string, now: Date) {
  const found = input.match(timePattern)?.[0]
  if (!found) return
  const day = found.match(/^(بعد بكر[هة]|بكر[هة]|غدا|اليوم|الليل[هة])/)
  if (!day) return found === 'الان' ? 'الآن' : found
  const offset = day[0].startsWith('بعد') ? 2 : /بكر|غدا/.test(day[0]) ? 1 : 0
  const date = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(now.getTime() + offset * 86_400_000))
  return found + ' (' + date + ')'
}

function append(draft: Draft, fact?: string) {
  if (!fact || draft.details?.includes(fact)) return
  draft.details = [draft.details, fact].filter(Boolean).join('، ')
}

function describe(draft: Draft, input: string, followUp: boolean) {
  if (draft.category === 'ac') {
    append(draft, 'مكيف')
    append(draft, input.match(acType)?.[0])
    append(
      draft,
      input.match(
        /ما يبرد|مايبرد|هواء حار|هوا حار|ضعف تبريد|ينقط|يقطر|يسرب ماء|ينزل موية|ما يشتغل|صوت عالي|تنظيف|غسيل|فك وتركيب|تركيب|صيانة/,
      )?.[0],
    )
  } else if (draft.category === 'print') {
    append(draft, 'طباعة')
    const qty = input.match(printQuantity)?.[0] ?? input.match(/^(?:طباعة\s+)?([1-9]\d*)[\s،,.]*$/)?.[1]
    if (qty && !choices.test(input) && !printQuantity.test(draft.details ?? '')) {
      append(draft, /^\d+$/.test(qty) ? qty + ' نسخة' : qty)
    }
    for (const pattern of [
      /a[345]/i,
      /\d+ صفح[هة]/,
      /ملون|الوان|اسود(?: وابيض)?/,
      /وجهين|وجه واحد|وجه وقفا/,
      /سلك|حراري|تجليد/,
    ]) {
      append(draft, input.match(pattern)?.[0])
    }
  } else if (draft.category === 'tow') {
    append(draft, 'سطحة')
    if (
      /(?:^|\s)(?:بمكان امن|في مكان امن|انا (?:بامان|امن)|الموقع امن|امن)(?:$|[\s،.])/.test(input) ||
      (followUp && /^(?:اي|نعم|ايوه|ايه)$/.test(input))
    )
      draft.safe = true
    const end =
      input.match(destination)?.[1] ??
      (followUp && draft.area && !input.includes(draft.area) ? input.match(district)?.[0] : undefined)
    if (end && !destination.test(normalized(draft.details ?? ''))) append(draft, 'إلى ' + end)
  }
}

function missing(draft: Draft) {
  const details = normalized(draft.details ?? '')
  if (!draft.category) return 'وش الخدمة اللي تحتاجها في الجبيل؟ صيانة مكيف، طباعة أو سطحة؟ وفي أي حي؟'
  if (draft.category === 'tow' && !draft.safe) return 'أول شيء، هل أنت بمكان آمن؟'
  const questions: string[] = []
  if (!draft.area) questions.push(draft.category === 'tow' ? 'من أي حي؟' : 'وش الحي؟')
  if (draft.category === 'ac' && !acType.test(details))
    questions.push('وش نوع المكيف، سبليت أو شباك أو غيره؟')
  if (draft.category === 'print' && (!printQuantity.test(details) || choices.test(details)))
    questions.push('كم نسخة بالضبط؟')
  if (draft.category === 'tow' && !destination.test(details))
    questions.push('وين الوجهة؟ اكتب «إلى» واسم الحي.')
  if (!draft.when) questions.push('متى تحتاجها؟')
  return questions.join(' ') || undefined
}

export function parseIntake(text: string, previous: Draft = {}, now = new Date()): Intake {
  const draft: Draft = { contact: 'private', ...previous }
  for (const key of ['area', 'when', 'details'] as const) {
    if (draft[key]) draft[key] = sanitizeText(draft[key]) || undefined
  }
  const safetyDenied =
    previous.category === 'tow' && !previous.safe && /^لا[،.! ]*$/.test(normalized(text))
  if (
    safetyDenied ||
    [text, previous.details, previous.area, previous.when].some((value) => value && dangerIn(value))
  ) {
    return {
      draft: {},
      danger: 'إذا فيه خطر، تواصل فورًا مع خدمات الطوارئ المحلية. أوقفنا طلب الخدمة.',
      summary: '',
    }
  }
  const input = normalized(hideContact(text))
  if (input) {
    const detected = categories.filter((category) => signs[category].test(input))
    if (detected.length > 1 || (detected[0] && draft.category && detected[0] !== draft.category)) {
      return {
        draft,
        question: 'خلنا نفصل الطلبين. كمل تفاصيل خدمة واحدة وافتح طلبًا ثانيًا للباقي.',
        summary: '',
      }
    }
    draft.category ??= detected[0]
    const amount = input.match(money)
    if (amount) {
      const value = Number((amount[1] ?? amount[2]).replace('٫', '.'))
      if (value <= 1_000_000) draft.budget = value
    }
    const noCalls =
      /بدون اتصال|ما ?ابي .*?(?:اتصال|يتصل|يكلم)|لا تتصل|لا احد يتصل|لا اريد اتصال|رقمي مخفي/
    if (noCalls.test(input)) draft.contact = 'private'
    else if (/رسايل فقط|راسلني|مراسلة فقط|كتابة فقط/.test(input)) draft.contact = 'messages'
    else if (/اتصلوا علي|خلهم يكلموني|ابي اتصال هاتفي/.test(input)) draft.contact = 'call'
    if (/(?:مو|غير|ماني) مستعجل/.test(input)) draft.urgent = false
    else if (/مستعجل|بسرعة|عاجل|الحين|الان(?!\p{L})/u.test(input)) draft.urgent = true
    const window = slot(input, now)
    if (window) draft.when = window
    const clean = input.replace(new RegExp(money, 'g'), '').replace(timePattern, '')
    const pickup = draft.category === 'tow' ? clean.split(destination)[0] : clean
    const area = pickup.match(/(?:^|\s)ب?حي\s+([ء-ي]{2,})/)?.[1] ?? pickup.match(district)?.[0]
    if (area && (!draft.area || draft.category !== 'tow')) draft.area = area
    if (
      draft.category === 'print' &&
      draft.details &&
      printQuantity.test(clean) &&
      !choices.test(clean)
    ) {
      draft.details = draft.details
        .replace(printQuantity, '')
        .replace(/،\s*،/g, '،')
        .replace(/،\s*$/, '')
    }
    if (draft.category === 'ac' && draft.details && acType.test(clean)) {
      draft.details = draft.details.replace(acType, '').replace(/،\s*،/g, '،').replace(/،\s*$/, '')
    }
    describe(draft, clean.trim(), Boolean(previous.category))
  }
  const question = missing(draft)
  const summary = [draft.details, draft.area, draft.when].filter(Boolean).join(' · ')
  return { draft, question, summary }
}
