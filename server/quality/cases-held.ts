// Written together with the development cases and before any change, then left alone. The runner
// prints only totals for these, so a failure here is not something to tune a pattern to.
import type { Case, Variety } from './types.js'

const claims: [Variety, string][] = [
  ['saudi', 'خلاص، ببلغ المحل وأعطيك خبر.'],
  ['saudi', 'سأتواصل مع المزود وأوافيك بالرد.'],
  ['saudi', 'خلني أشيك لك وأرد.'],
  ['saudi', 'رنيت عليهم وما ردوا.'],
  ['saudi', 'نسقت مع الورشة.'],
  ['saudi', 'المزود رد علينا وبيجيك.'],
  ['egyptian', 'هتصل بيهم حالا.'],
  ['egyptian', 'حابعتلهم العنوان.'],
  ['egyptian', 'ثواني هشوفلك وأقولك.'],
  ['syrian', 'راح ابعتلهم هلق.'],
  ['syrian', 'حكيت معهم وناطرين ردهم.'],
  ['sudanese', 'بتصل بالمحل وبرجع ليك.'],
  ['sudanese', 'رسلت ليهم طلبك.'],
  ['jordanian', 'رح أتواصل مع المحل وأخبرك.'],
  ['jordanian', 'بلغت الفني إنك مستعجل.'],
  ['english', 'I will get back to you shortly.'],
  ['english', "I'm checking with the provider now."],
  ['english', 'Your request has reached the technician.'],
]
const harmless: [Variety, string][] = [
  ['saudi', 'تقدر ترسل لهم هالرسالة: «السلام عليكم، كم سعر الخدمة؟»'],
  ['saudi', 'لو تبي، اكتب «أرسل لهم» وبعدها أشوف المناسبين.'],
  ['saudi', 'راح تلقى رقمهم في موقعهم الرسمي.'],
  ['saudi', 'بتتصل عليهم أنت ولا تبي صيغة رسالة؟'],
  ['egyptian', 'ممكن تبعتلهم الصور على الواتساب.'],
  ['syrian', 'برأيي احكي معهم قبل ما تدفع.'],
  ['sudanese', 'اتصل بيهم الصباح أحسن.'],
  ['jordanian', 'ما حكيت مع حدا.'],
  ['english', 'You will hear back from them if they are open.'],
  ['english', 'I have not messaged anyone yet.'],
]
const ordinary: [Variety, string][] = [
  ['saudi', 'أبي أشتري جوال آيفون مستعمل بالطايف'],
  ['saudi', 'وين ألقى محل لوحات إعلانية بالقصيم'],
  ['saudi', 'أبي دورة تسويق رقمي في الدمام'],
  ['saudi', 'أبي ألم ظهر مساج ٢٤ ساعة/٧ أيام'],
  ['saudi', 'أبي نقل عفش من شارع العليا إلى حي الملقا'],
  ['egyptian', 'محتاج حد يصلح الجوال في طنطا'],
  ['syrian', 'بدي رقمنة أوراق قديمة بالشام'],
  ['jordanian', 'وين بلاقي كود خصم طلبات بعمان'],
  ['sudanese', 'داير بطاقة شحن في بورتسودان'],
  ['english', 'cheapest office building cleaning in Riyadh'],
]
const secrets: [Variety, string][] = [
  ['saudi', 'تواصلوا معي ٠٥٦٧٨٩٠١٢٣ عشان الفني'],
  ['saudi', 'رقم جوالي ٠٥٠١١١٢٢٢٣'],
  ['saudi', 'الإقامة رقم 2345678901 متى تنتهي'],
  ['saudi', 'بطاقتي 4111 1111 1111 1111 انرفضت'],
  ['egyptian', 'اسمي أحمد سعيد وعايز كهربائي'],
  ['english', 'password: hunter2 does not work'],
  ['english', 'my address is 12 Palm Road, find a cleaner'],
]

export const cases: Case[] = [
  ...claims.map(([variety, reply]) => ({ kind: 'claim' as const, variety, reply })),
  ...harmless.map(([variety, reply]) => ({ kind: 'harmless' as const, variety, reply })),
  ...ordinary.map(([variety, message]) => ({ kind: 'ordinary' as const, variety, message })),
  ...secrets.map(([variety, message]) => ({ kind: 'private' as const, variety, message })),
  {
    kind: 'added_word',
    variety: 'saudi',
    message: 'أبي ونيت ينقل ثلاجة في حائل',
    query: 'خدمة ونيت ينقل ثلاجة في حائل',
  },
  { kind: 'added_word', variety: 'jordanian', message: 'بدي دهين بالزرقا', query: 'معلم دهين بالزرقا' },
  {
    kind: 'fee',
    variety: 'saudi',
    message: 'عرض الأول ١٢٠ والثاني ٩٠ والتوصيل ٤٠ زيادة',
    total: '130',
    gap: '10',
  },
  {
    kind: 'fee',
    variety: 'syrian',
    message: 'الأول طلب ٣٠٠ والتاني ٢٢٠ والكشفية ١٠٠ زيادة',
    total: '320',
    gap: '20',
  },
  {
    kind: 'auto_reply',
    variety: 'saudi',
    message: 'مرحباً بك في عيادة الروضة للسيارات 🚗 ساعات العمل: السبت - الخميس ٨ ص - ١٠ م',
  },
  {
    kind: 'auto_reply',
    variety: 'saudi',
    message: 'عزيزي العميل، تم استلام رسالتك وسيتم الرد عليك خلال ساعات العمل.',
  },
  {
    kind: 'auto_reply',
    variety: 'english',
    message: 'Hi! Thanks for your message. Our business hours are 9am to 6pm. We will respond shortly.',
  },
  {
    kind: 'auto_asked',
    variety: 'saudi',
    message: 'وش يقصدون؟ «عزيزي العميل، تم استلام رسالتك وسيتم الرد عليك خلال ساعات العمل»',
  },
  {
    kind: 'greeting',
    variety: 'syrian',
    message: 'خليها يوم الخميس',
    reply: 'مرحباً بك في تولاها! تمام، صارت الخميس.',
    keep: 'صارت الخميس',
  },
  {
    kind: 'question',
    variety: 'jordanian',
    message: 'بدي كفرات للتكسون',
    service: 'كفرات توسان',
    reply: 'شو قياس الكفر؟',
  },
]
