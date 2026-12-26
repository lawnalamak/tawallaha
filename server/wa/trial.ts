import type { Turn } from './agents.js'

// The text trial only drafts messages. Never report a lookup, booking or send.
const privacy = 'https://tawallaha-wa-pilot.lawnalamak.workers.dev/privacy'
const start = 'وش تحتاج؟ اكتب طلبك بطريقتك وأنا أرتّبه لك.'
const capabilities =
  'أنا تولاها، مساعد آلي. أقدر أرتّب لك طلبك في رسالة جاهزة ترسلها بنفسك. البحث ومراسلة الجهات ما اشتغلوا للحين.'
const sensitive =
  /(?:[0-9٠-٩۰-۹][ .-]*){7}|@|https?:|رمز التحقق|رقم الهوية|كلمة (السر|المرور)|بطاقة البنك|آيبان/iu

function normalize(input: string) {
  return input
    .trim()
    .replace(/[ًٌٍَُِّْـ]/gu, '')
    .replace(/[أإآ]/gu, 'ا')
    .replace(/ة/gu, 'ه')
    .replace(/[٠-٩۰-۹]/gu, (d) => String(d.charCodeAt(0) % 16))
    .replace(/\s+/gu, ' ')
    .replace(/[!.،؟?]+$/gu, '')
    .trim()
}

function smallTalk(s: string) {
  if (/^(?:السلام عليكم|سلام عليكم|السلام)(?: ورحمه الله(?: وبركاته)?)?$/.test(s))
    return 'وعليكم السلام ورحمة الله 🌷 وش ودّك أتولّاه لك؟'
  if (
    /^(?:سلام|هلا+|هلا والله|هلا فيك|اهلا|اهلين|مرحبا+|مرحبتين|يا هلا|تجربه|اختبار|ابدا|هاي|hi|hello)(?: يا تولاها)?$/i.test(
      s,
    )
  )
    return 'يا هلا 👋 معك تولاها، مساعد آلي. وش تحتاج؟'
  if (/^(?:كيف حالك|كيفك|شلونك|وش اخبارك|كيف الحال|علومك)(?: يا تولاها)?$/.test(s))
    return 'بخير، الله يسعدك! وش أقدر أساعدك فيه؟'
  if (/^(?:مشكور|تسلم|يعطيك العافيه|شكرا+|شكرا لك|الله يعافيك|ما قصرت|ماقصرت|كفو)$/.test(s))
    return 'العفو، حيّاك بأي وقت 🌷'
  if (/^(?:صباح|مساء) (?:الخير|النور)$/.test(s))
    return (s.startsWith('صباح') ? 'صباح' : 'مساء') + ' النور، وش تحتاج؟'
  if (
    /^(?:وش|ايش|وشو|من|مين|كيف) (?:انت|تسوي|تقدر تسوي|تشتغل|خدمتك|خدماتك|فايدتك|تساعدني|تقدر تساعدني|اسمك)$|^مساعده$/.test(
      s,
    )
  )
    return capabilities
  if (/^(?:الخصوصيه|خصوصيه|سياسه الخصوصيه)$/.test(s)) return privacy
  if (/^(?:ارسلها|تواصل معهم|كلمهم|ارسل|وش صار|لقيت|حصلت|وين النتائج|وش لقيت|ابحث|دور لي)$/.test(s))
    return 'ما بحثت ولا تواصلت مع أحد. المتاح الآن إني أجهّز لك رسالة ترسلها بنفسك.'
  if (/^(?:مو كذا|ما فهمتني|مافهمتني|مو هذا قصدي|ما عجبني|غلط|ردك مو حلو)$/.test(s))
    return 'وش اللي فهمته غلط؟ اكتب «طلب جديد» ومعه اللي تبيه وأبدأ من جديد.'
}

const hasBudget = /ميزاني|حدي |تحت \d|اقل من \d|\d\s*(?:الف|ريال|مليون)|\d{5}/
const hasLocation =
  /الرياض|جده|مكه|المدينه|الشرقيه|الدمام|الخبر|الجبيل|ابها|تبوك|القصيم|الطايف|حي |في \S+|بال\S+/
const models = /كامري|كورولا|يارس|النترا|سوناتا|تاهو|لكزس|فورد|تويوتا|نيسان|هوندا|مازدا/
function details(s: string) {
  if (
    /سطحه|ونش|(?:سيارت|موتر|سياره).*(?:خرب|تعطل|عطل|طف|ما تشتغل|ما اشتغل|وقف)|(?:تعطل|خرب|وقف|طف).*سيار/.test(
      s,
    )
  ) {
    const tow = /سطحه|ونش/.test(s)
    const question = !tow
      ? 'تحتاج سطحة تنقل السيارة، أو فني يجيك؟'
      : !models.test(s)
        ? 'وش نوع السيارة؟'
        : !/ الى | الي | لـ| من .+ ل/.test(s)
          ? 'من وين لوين تبي تنقلها؟ يكفي اسم الحي.'
          : ''
    return {
      question,
      closing: tow ? 'كم تكلف النقلة ومتى تقدر توصل؟' : 'هل تتوفر خدمة فحص في الموقع، وكم تكلف؟',
    }
  }
  if (/مكيف|تكييف/.test(s)) {
    const problem =
      /ما يبرد|مايبرد|ما يشتغل|مايشتغل|حار|ينقط|تسريب|خرب|عطل|صوت|فريون|يفصل|تنظيف|تركيب|صيانه/.test(s)
    const kind = /سبل[ي]*ت|اسبل[ي]*ت|شباك|مركزي|دكت|كاسيت|صحراوي/.test(s)
    return {
      question: !problem ? 'وش المشكلة اللي لاحظتها في المكيف؟' : !kind ? 'وش نوع المكيف عندك؟' : '',
      closing: /تركيب|تنظيف/.test(s)
        ? 'كم السعر شامل الزيارة ومتى أقرب موعد؟'
        : 'كم رسوم الكشف؟ وهل تخصمونها من سعر الإصلاح؟',
    }
  }
  if (/شقه|شقق|فيلا|سكن|عقار/.test(s)) {
    const buy = /تمليك|اشتري|للبيع|شراء/.test(s)
    return {
      question: !hasLocation.test(s)
        ? 'في أي مدينة تبي السكن؟'
        : !hasBudget.test(s)
          ? buy
            ? 'كم حدّك للشراء؟'
            : /ايجار/.test(s)
              ? 'كم حدّك للإيجار؟'
              : 'تبي إيجار أو تمليك؟'
          : '',
      closing: buy
        ? 'وش السعر النهائي ومتى أقدر أعاين العقار؟'
        : /ايجار|سنوي|شهري/.test(s)
          ? 'كم الإيجار شامل الرسوم؟ وكيف الدفعات؟'
          : 'وش المتاح بهالمواصفات وكم السعر شامل الرسوم؟',
    }
  }
  if (models.test(s) || /سياره|مركبه/.test(s)) {
    return {
      question:
        !models.test(s) && !/(?:موديل|20\d\d)/.test(s)
          ? 'وش نوع السيارة اللي في بالك؟'
          : !hasBudget.test(s)
            ? 'كم حدّك بالسعر؟'
            : '',
      closing: 'وش السعر النهائي والممشى؟ وهل يتوفر تقرير فحص؟',
    }
  }
  if (/سباك|تسريب|كهربائي|فني|صيانه/.test(s))
    return {
      question: hasLocation.test(s) ? '' : 'في أي حي تحتاج الزيارة؟',
      closing: 'متى تقدر تجي وكم رسوم الزيارة؟',
    }
  return { question: '', closing: 'هل تقدرون توفرون طلبي؟ وكم السعر والوقت المتوقع؟' }
}

export function trialReply(text: string, history: Turn[]) {
  const simple = (reply: string) => ({ reply, remember: false })
  const s = normalize(text)
  const chat = smallTalk(s)
  if (chat) return simple(chat)
  if (sensitive.test(text)) return simple('اكتب الطلب بدون أرقام تواصل أو روابط أو معلومات خاصة.')
  const previous = history
    .filter((t) => t.role === 'user' && !smallTalk(normalize(t.content)))
    .map((t) => t.content)
  const wantsDraft = /^(?:جهز|جهزها|جهز الطلب|صياغه|المسوده|اعرض الطلب|اكتبها|اكتب الرساله)$/.test(s)
  if (/^(?:اي|نعم|ايوه|تمام|اوكي|لا|طيب)$/.test(s))
    return simple(previous.length ? 'إذا تبي المسودة اكتب «جهزها»، أو أرسل أي تفصيل تبي تضيفه.' : start)
  if (wantsDraft && !previous.length) return simple(start)
  if (!wantsDraft && (text.length > 1450 || previous.length >= 4))
    return simple('اكتب «جهزها» لعرض المسودة أو «طلب جديد» مع ملخص طلبك.')
  const parts = wantsDraft ? previous : [...previous, text]
  const body = parts
    .join('، ')
    .replace(/^(?:السلام عليكم|مرحبا|هلا)[،,\s]+/u, '')
    .replace(/^(?:دور|دوّر|ابحث|شوف|شف)\s*لي\s+(?:عن\s+)?/u, 'أبحث عن ')
  if (body.length > 1450) return simple('اختصر آخر تفصيل شوي عشان أقدر أضيفه للطلب.')
  const { question, closing } = details(normalize(body))
  if (!wantsDraft && !previous.length && question) return { reply: question, remember: true }
  return {
    reply: 'هذي صيغة تقدر ترسلها بنفسك 👇\n\nالسلام عليكم، ' + body + '\n' + closing,
    remember: !wantsDraft,
  }
}
