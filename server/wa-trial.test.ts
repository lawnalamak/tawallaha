import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trialReply } from './wa/trial.js'

test('small talk does not become part of a service request', () => {
  for (const line of [
    'هلا',
    'السلام عليكم',
    'كيف حالك؟',
    'مشكور',
    'يعطيك العافية',
    'مين أنت؟',
    'تمام',
  ]) {
    const result = trialReply(line, [])
    assert.equal(result.remember, false, line)
    assert.doesNotMatch(result.reply, /ميزاني|طلب جديد|تجربة صياغة/)
  }
  const { reply } = trialReply('سبليت', [
    { role: 'user', content: 'المكيف خربان' },
    { role: 'user', content: 'كيف حالك' },
  ])
  assert.match(reply, /خربان، سبليت/)
  assert.doesNotMatch(reply, /كيف حالك/)
})

test('draft trial follows the problem and skips redundant questions', () => {
  assert.match(trialReply('سيارتي ما تشتغل', []).reply, /سطحة.*فني/)
  assert.match(trialReply('أبي شقة بالرياض', []).reply, /إيجار أو تمليك/)
  assert.match(trialReply('شقة للإيجار بالرياض', []).reply, /حدّك/)
  const car = trialReply('دور لي كامري ٢٠٢١ بالرياض تحت ٧٠ ألف', []).reply
  assert.match(car, /أبحث عن كامري ٢٠٢١/)
  assert.doesNotMatch(car, /الميزانية|حدّك|وش الموديل/)
  const ac = trialReply('المكيف سبليت ما يبرد', []).reply
  assert.match(ac, /رسوم الكشف/)
  assert.doesNotMatch(ac, /وش نوع|وش المشكلة/)
})

test('requests for real action and privacy stay out of drafts', () => {
  for (const line of ['كلمهم', 'وش لقيت؟', 'ارسلها', 'وين النتائج؟']) {
    const action = trialReply(line, [{ role: 'user', content: 'أحتاج فني' }])
    assert.equal(action.remember, false)
    assert.match(action.reply, /ما بحثت ولا تواصلت/)
  }
  assert.match(trialReply('الخصوصية', []).reply, /\/privacy$/)
  assert.equal(trialReply('رقم الهوية ١٢٣٤٥٦٧٨٩٠', []).remember, false)
})
