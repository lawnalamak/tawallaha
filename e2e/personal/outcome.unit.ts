/** حارس الصياغة حين لا تغيير ولا إشارة رفض: ما يُستبدل وما يُترك. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { honestReply } from '../../server/personal/outcome'

const run = (reply: string, message = 'متابعة', refused = 0) =>
  honestReply({ language: 'ar', message, reply, applied: [], refused, open: true })
const unchanged = 'ما تغيّر شي في طلباتك.'

test('ادّعاء تغيير بلا عملية يُستبدل', () => {
  for (const reply of [
    'تم التعديل',
    'عدّلت لك الموعد.',
    'غيّرت الميزانية',
    'تم تحديث طلبك، تبي شي ثاني؟',
    'التعديل تم.',
    'ألغيت طلبك',
    'I have updated your request.',
    'Your booking has been changed.',
  ])
    assert.equal(run(reply), unchanged, reply)
})

test('النفي والسؤال والمسودة والجواب العادي تبقى كما هي', () => {
  for (const reply of [
    'ما عدّلت شي بعد.',
    'لم يتم تعديل الموعد.',
    'إذا غيّرت رأيك قل لي.',
    'متى آخر مرة غيّرت الزيت؟',
    'أي حي في جدة؟',
  ])
    assert.equal(run(reply), reply, reply)
  const draft = 'تم تعديل الموعد إلى الأحد، نعتذر عن الإزعاج.'
  assert.equal(run(draft, 'اكتب رسالة للزبون'), draft)
})

test('طلب تغيير لم ينفذ يُسبق بالحقيقة ويبقى سؤال المساعد', () => {
  assert.equal(run('لأي يوم؟', 'غيّر الموعد'), unchanged + '\nلأي يوم؟')
})

test('الرفض يهمل رد النموذج مهما قال', () => {
  assert.equal(run('أبشر، صار زي ما تبي', 'متابعة', 1), 'ما غيّرت شي: التغيير المطلوب ما انطبق.')
})
