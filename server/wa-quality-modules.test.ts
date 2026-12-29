// Pieces the reply path uses: what may leave for a public search, which search words to keep, and
// what to do with a shop's automatic message or a repeated introduction.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { holdsPrivateData } from './intelligence/quality/private-text.js'
import { groundedQuery } from './intelligence/quality/grounded-query.js'
import { isStoreAutoReply } from './intelligence/quality/auto-reply.js'
import { withoutIntro } from './intelligence/quality/intro.js'

test('personal details keep a message out of the public search', () => {
  const missed = [
    'كلموني على 0551234567',
    'جوالي هو 05 5123 4567 أبي سطحة',
    'رقم هويتي ١٠٢٣٤٥٦٧٨٩ وش حالة طلبي',
    'رقمي ٠٥٥١٢',
    'رقمي هو صفر خمسة خمسة',
    'كلمة المرور حقتي abc123 ما تشتغل',
    'الرقم السري 4481',
    'رمز التحقق 448812 وصلني',
    'اسمي محمد العتيبي أبي فني',
    'عنواني حي النرجس شارع ٥ مبنى ١٢',
    'أبي فني تكييف حي النرجس شارع ٥ فيلا ٣',
    'شقة رقم 12 في برج النخيل',
    'بيتي في حي الملقا شارع ١٥ فيلا ٧',
    'أنا ساكن عمارة 12 شقة 4',
    'لوحة سيارتي أ ب ج ١٢٣٤',
    'ايميلي ahmad@example.com',
    'my email is someone@example.com find me a plumber',
    'my name is John Smith',
    'my address is 12 King Street',
    'IBAN SA0380000000608010167519 which bank',
    'حسابي البنكي SA03 8000 0000 6080 1016 7519',
    'my passport number is A1234567',
    'token: sk-proj-9aF3kQ81LmZz0',
    'موقعي https://maps.example.com/x1',
    'تابعني @someone_99',
    'میرا نام علی ہے',
    'मेरा नंबर बाद में',
    'আমার ঠিকানা ঢাকা',
  ].filter((t) => !holdsPrivateData(t))
  assert.deepEqual(missed, [])
})

test('ordinary requests that only mention such things are searchable', () => {
  const blocked = [
    'أبي محل يصلح جوالي بالدمام',
    'أبي طباعة رقمية بالرياض',
    'أبي تسويق رقمي لمتجري',
    'أبي تصميم هوية بصرية بجدة',
    'أبي لوحة محل بجدة',
    'أبي مطعم يفتح الساعة ٥:٣٠ الفجر بالخبر',
    'أبي محل قهوة على شارع التحلية بجدة',
    'أبي شقة على شارع التحلية شقة ٣ غرف',
    'أبي فيلا ٥ غرف بالرياض',
    'أبي مقاول يرمم مبنى قديم في أبها',
    'أبي كود خصم لمتجر أثاث',
    'وين أجدد بطاقة الأحوال بالرياض',
    'كيف أغير كلمة المرور في أبشر',
    'أبي صدام كامري ٢٠٢١ بحدود 1500',
    'أبي شقة غرفتين بحدود ٣٥ ألف سنوي',
    'محل 24/7 بالرياض',
    'مبرمج C++ خبرة 5+ سنوات',
    'Find a phone repair shop on King Street that opens 24/7',
    'passport photo studio near the city center',
    'email marketing agency in Riyadh',
  ].filter(holdsPrivateData)
  assert.deepEqual(blocked, [])
})

test('words the model added are dropped, never sent; a query that is mostly invented is refused', () => {
  const said = new Set('بنشر كفري بالجبيل الصناعية'.split(' '))
  assert.equal(groundedQuery('بنشر متنقل الجبيل الصناعية', said, []), undefined)
  assert.equal(
    groundedQuery('بنشر متنقل الجبيل الصناعية', said, ['ب', 'ال', 'بال']),
    'بنشر الجبيل الصناعية',
  )
  assert.equal(groundedQuery('بنشر كفري', said, []), 'بنشر كفري')
  assert.equal(
    groundedQuery('أفضل سباك في مدينة نصر', new Set('عايز سباك في مدينة نصر'.split(' ')), []),
    'سباك في مدينة نصر',
  )
  assert.equal(groundedQuery('فنادق رخيصة في دبي', said, []), undefined)
  assert.equal(groundedQuery('بنشر متنقل سريع رخيص', said, []), undefined)
})

test('a shop’s own automatic message is recognised', () => {
  const missed = [
    'أهلاً بكم في مغسلة النخيل، أوقات الدوام من ٩ صباحاً إلى ١١ مساءً. سيتم الرد عليكم في أقرب وقت.',
    'شكراً لتواصلكم مع ورشة الأمل. نحن خارج أوقات العمل حالياً وسنرد عليكم في أقرب فرصة.',
    "Thank you for contacting Oasis Flowers! We're currently away and will reply as soon as possible.",
    'عميلنا العزيز، شكرا لتواصلك معنا. ساعات العمل من 10 ص حتى 10 م.',
  ].filter((t) => !isStoreAutoReply(t))
  assert.deepEqual(missed, [])
})

test('a person asking about such a message, or their own request, is answered', () => {
  const ignored = [
    'أهلاً بكم في مغسلة النخيل، أوقات الدوام من ٩ إلى ١١، سيتم الرد عليكم. متى يفتحون؟',
    'لخص لي: شكراً لتواصلكم مع ورشة الأمل. نحن خارج أوقات العمل وسنرد عليكم',
    'صيغ لي رد تلقائي لمحلي: أهلاً بكم، نحن خارج الدوام وسنرد عليكم',
    'أبي محل أوقات عمله ٢٤ ساعة',
    'السلام عليكم، شكراً على المساعدة',
    'وش أوقات دوام البريد؟',
    'Thank you for contacting me yesterday, can you find a florist?',
  ].filter(isStoreAutoReply)
  assert.deepEqual(ignored, [])
})

test('an introduction or an unprompted greeting is removed from a reply', () => {
  assert.equal(
    withoutIntro('أهلًا بك! أنا تولاها مساعدك الذكي. تمام، صارت ثلاث غرف.', 'خلها ثلاث غرف'),
    'تمام، صارت ثلاث غرف.',
  )
  assert.equal(
    withoutIntro('أهلاً وسهلاً، أنا تولاها. ماشي، خليتها بكرة.', 'خليها بكرة'),
    'ماشي، خليتها بكرة.',
  )
  assert.equal(
    withoutIntro('وعليكم السلام، وش موديل السيارة؟', 'السلام عليكم أبي بطارية'),
    'وعليكم السلام، وش موديل السيارة؟',
  )
  assert.equal(withoutIntro('أنا تولاها، مساعدك.', 'مين انت'), 'أنا تولاها، مساعدك.')
  assert.equal(withoutIntro('أهلًا بك!', 'خلها بكرة'), 'أهلًا بك!')
  assert.equal(withoutIntro("Hi there! I'm Tawallaha. Which city?", 'need a plumber'), 'Which city?')
  assert.equal(withoutIntro('هلا والله ما عندي خبر عنه.', 'وش صار'), 'هلا والله ما عندي خبر عنه.')
})
