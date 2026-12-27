// TA-20: how a refusal is read in Saudi, Egyptian, Syrian, Jordanian and Sudanese wording.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNo, isYes, readRefusal } from './wa/cancel-intent.js'

const whole: Record<string, string[]> = {
  saudi: [
    'خلاص ما أبي',
    'خلاص ما ابغى',
    'خلاااص مابي',
    'ما عاد أبي، يعطيك العافية 🙏',
    'هونت',
    'خلاص كنسل',
    'كنسل الطلب',
    'ما أبيه',
    'مو محتاج خلاص',
    'ما له داعي',
    'ما أبي يا غالي',
  ],
  egyptian: [
    'خلاص مش عايز',
    'مش عاوزاه خلاص',
    'مبقتش محتاج',
    'معنتش عايز',
    'خلاص بلاش',
    'الغي الأوردر',
    'الغيه لو سمحت',
    'مالوش لزوم',
    'مش عايز ده',
  ],
  syrian: ['خلص ما بدي', 'ما بدي ياه', 'بطلت', 'كنسلو', 'ما عاد بدي', 'ما في داعي', 'خلص هلق ما بدي'],
  jordanian: ['خلص بديش', 'ما بديش اياه', 'كنسله يا خوي', 'بطلنا خلص', 'صرفت نظر'],
  sudanese: [
    'خلاص ما داير',
    'ما دايرو',
    'ما دايرها خلاص',
    'ألغيهو',
    'ما عايز تاني',
    'تاني ما داير',
    'ما ليهو لزوم',
  ],
}
for (const [dialect, phrases] of Object.entries(whole))
  test('TA-20 ' + dialect + ' wording for ending the request', () => {
    for (const phrase of phrases)
      assert.deepEqual(readRefusal(phrase), { kind: 'close', about: [] }, phrase)
  })

test('TA-20 a negated cancellation keeps the request', () => {
  for (const phrase of [
    'لا تلغي',
    'لا تلغيه',
    'ما أبي ألغيه',
    'مش عايز ألغي الطلب',
    'متلغيش',
    'ما بدي كنسل',
    'ما داير ألغيهو',
    'ما قلت لك الغيه',
  ])
    assert.equal(readRefusal(phrase)?.kind, 'keep', phrase)
})

test('TA-20 turning down a quote is not ending the request', () => {
  for (const phrase of [
    'ما أبي العرض الثاني',
    'مش عايز العرض ده',
    'ما بدي هالسعر',
    'غالي ما أبيه',
    'ما داير العرض دا',
    'ما أبي الثاني',
    'الغي العرض الأول',
    'مش عايز المحل ده',
  ])
    assert.equal(readRefusal(phrase)?.kind, 'offer', phrase)
})

test('TA-20 refusing one term is a change, not an ending', () => {
  for (const phrase of [
    'ما أبي بكرة خلها الخميس',
    'مش عايز النهارده خليها بكرة',
    'ما بدي بالرياض غيرها لجدة',
    'الغ الساعة خمسة وخلها ستة',
    'ما داير اليوم، داير بكرة',
  ])
    assert.equal(readRefusal(phrase)?.kind, 'change', phrase)
})

test('TA-20 a named thing is reported, so another request is not taken for this one', () => {
  assert.deepEqual(readRefusal('ما أبي السباك'), { kind: 'close', about: ['سباك'] })
  assert.deepEqual(readRefusal('ما أبي شي ثاني'), { kind: 'close', about: ['شي'] })
})

test('TA-20 questions and ordinary messages are not refusals', () => {
  for (const phrase of [
    'أبي سباك',
    'غير الميزانية',
    'كيف ألغي الطلب؟',
    'لو ألغيت وش يصير',
    'وش صار على طلبي',
    'نعم',
    'لا',
    'تمام',
    'أبي سكر',
    'خلاص',
  ])
    assert.equal(readRefusal(phrase), undefined, phrase)
})

test('TA-20 only a clear yes confirms', () => {
  for (const phrase of ['نعم', 'ايه', 'أيوا', 'اي الغيه', 'آه كنسله', 'نعم ألغه', 'أكيد', 'الغيه'])
    assert.equal(isYes(phrase), true, phrase)
  for (const phrase of ['تمام', 'لا', 'لا تلغيه', 'نعم بس بكرة', 'ما أبي', 'ايه العرض الثاني'])
    assert.equal(isYes(phrase), false, phrase)
  for (const phrase of ['لا', 'لأ', 'لا خله', 'لا ما أبي']) assert.equal(isNo(phrase), true, phrase)
})
