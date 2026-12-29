// The model cannot contact, send, book, search later or come back to the customer. Wording that
// says it did or will is replaced, in the dialects customers write. A backstop over wording.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimsAction } from './intelligence/quality/action.js'

const none = (list: string[]) => assert.deepEqual(list.filter(claimsAction), [])
const all = (list: string[]) =>
  assert.deepEqual(
    list.filter((text) => !claimsAction(text)),
    [],
  )

test('a promise to contact someone is a claim, in each dialect', () => {
  all([
    'أبشر بكلمهم الحين',
    'بتواصل مع المحل وأشوف.',
    'راح أتواصل معهم.',
    'خليني أكلمهم لك.',
    'سأتواصل مع المزود.',
    'هكلمهم دلوقتي.',
    'هبعتلهم الطلب.',
    'حابعتلهم العنوان.',
    'حأتصل بيهم هسي.',
    'حنتصل عليهم.',
    'رح احكي معهم.',
    'هلأ ببعتلهم.',
    'رح أبعتلهم الطلب.',
    'ببلغ الفني إنك مستعجل.',
    'بحجز لك الساعة ٥.',
  ])
})

test('a promise to search or come back later is a claim: nothing runs after the reply', () => {
  all([
    'برجع لك بعد شوي.',
    'بدور لك وأرجع لك.',
    'جاري البحث لك، لحظات.',
    'جاري التواصل مع المزود.',
    'ثواني أشيك لك.',
    'قاعد أدور لك.',
    'هدورلك وأقولك.',
    'هسا بشوفلك وبرجعلك.',
    'أبشر، بذكرك قبل الموعد.',
    "I'll contact them now.",
    "I'm calling them for you.",
    'Let me message the shop for you.',
    'I will get back to you shortly.',
    'Searching now, one moment.',
  ])
})

test('saying someone received, answered or is coming needs the application, not the model', () => {
  all([
    'وصلهم طلبك.',
    'استلم الفني طلبك.',
    'المزود رد علينا.',
    'الفني بيجيك الساعة ٥.',
    'وننتظر ردهم.',
    'بعتلهم طلبك.',
    'خبرتهم إنك مستعجل.',
    'حجزتلك الميعاد.',
    'كلمتلك المحل.',
    'رنيت عليهم وما ردوا.',
    'حكيت معهم.',
    'نسقت مع الورشة.',
    'The shop has received your request.',
    'Your request has reached the technician.',
  ])
})

test('advice, offers, drafts, conditions and the customer’s own actions stay', () => {
  none([
    'تقدر تكلمهم مباشرة.',
    'تبيني أجهز لك رسالة ترسلها لهم؟',
    'تبي أدور لك وأرد عليك؟',
    'أرسل لي المدينة وبدور لك.',
    'قولي المنطقة وهدورلك.',
    'إذا بعتلهم الرسالة خبرني.',
    'بتتصل عليهم بنفسك ولا تبي صيغة؟',
    'هتكلمهم بنفسك؟',
    'رح تحكي معهم إنت؟',
    'ما كلمت أحد، وهذي صيغة ترسلها لهم.',
    'ما راح أتواصل معهم بدون إذنك.',
    'ترسل لهم هالرسالة: «السلام عليكم، بكلمكم بكرة بخصوص الطلب»',
    'برسل لك الصيغة تحت.',
    'بكتب لك المسودة الحين.',
    'بذكر لك الأسعار المنتشرة.',
    'بخبرك بالخطوات: أولًا قارن السعر.',
    'سعيدين بتواصلك معنا.',
    'بعت سيارتك؟',
    'بكم السعر؟',
    'I can draft a message you can send them.',
    "Send me the city and I'll search.",
    'I have not messaged anyone yet.',
    'You will hear back from them if they are open.',
  ])
})

// The older private check in the reply path also stopped these. They move here so there is one.
test('saved, reminded and the other supported languages are claims too', () => {
  all([
    'تم حفظ طلبك.',
    'تم التذكير.',
    'I’ll remind you tomorrow.',
    'Your reminder is set.',
    'Booking confirmed.',
    'بک کر دیا',
    'بھیج دیا',
    'बुक कर दिया',
    'भेज दिया',
    'বুক করেছি',
    'পাঠিয়ে দিয়েছি',
  ])
  none(['ما تم حفظ أي شي.', 'احفظ الرقم عندك.'])
})
