// TA-19: nothing in the model can contact, send, book or pay, so wording that says it happened is
// never shown. A wording backstop for Arabic and English, not proof that every phrasing is caught.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimsAction } from './intelligence/quality/action.js'

test('TA-19 claims of contact, sending, booking or a coming visit are recognised', () => {
  for (const claim of [
    'تمام، حجزت.',
    'حجزت لك موعد بكرة',
    'وحجزت لك الساعة ٥',
    'تمّ الحجز، ننتظرك.',
    'تم تأكيد الموعد',
    'كلّمت المحل ووافق.',
    'كلمنا المحل، وبيجيك الفني الساعة ٥.',
    'تواصلت، وبانتظار ردهم',
    'تواصلنا مع المحلات وبانتظار ردهم.',
    'أرسلتها لهم.',
    'أرسلنا طلبك لثلاث جهات',
    'راسلناهم وأكدوا',
    'رسلت لهم التفاصيل',
    'الموعد محجوز باسمك.',
    'موعدك مؤكد',
    'طلبك انرسل للمزودين',
    'وصل طلبك للمحل',
    'المحل بيتواصلون معك قريب.',
    'راح يتصل فيك الفني',
    'السباك في الطريق إليك',
    'I have contacted the shop.',
    "I've already contacted them.",
    'We have booked it for you.',
    'We sent your request to three providers.',
    'Your appointment has been booked.',
    'Your booking is confirmed for 5pm.',
    'The provider has been contacted.',
    'A technician will call you shortly.',
  ])
    assert.ok(claimsAction(claim), claim)
})

test('TA-19 denials, questions, conditions, offers and advice stay', () => {
  for (const fine of [
    'ما تواصلت مع أحد.',
    'ما حجزت أي موعد ولا أرسلت شي.',
    'لم يتم الحجز.',
    'ما تم إرسال طلبك لأحد.',
    'هل تم الحجز من قبل؟',
    'حجزت من قبل؟',
    'إذا تم الحجز أرسل لي التفاصيل.',
    'لو كلمت المحل اسأله عن الضمان.',
    'بعد ما ترسل الرابط يقدر المحل يضيف عرضه.',
    'أرسل الرابط للمحل وبعدها يتواصل معك إذا وافقت.',
    'الحجز المسبق أفضل في المواسم.',
    'تقدر تحجز من موقعهم.',
    'ما أقدر أحجز أو أتواصل معهم بنفسي.',
    'المحل يقول إنه يفتح الساعة ٩.',
    'I have not contacted anyone.',
    'No one was contacted and nothing was booked.',
    'Has your appointment been booked?',
    'If your booking is confirmed, keep the receipt.',
    'You can contact them and ask for a quote.',
    'Once you send the link, the shop may call you.',
    'I cannot book for you.',
  ])
    assert.ok(!claimsAction(fine), fine)
})
