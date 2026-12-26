import assert from 'node:assert/strict'
import test from 'node:test'
import { parseIntake, sanitizeText } from './intake.js'

test('asks for the missing AC facts, then understands a short answer without dropping the first turn', () => {
  const first = parseIntake('مكيف المجلس يطلع هواء حار، أبي أحد يجي اليوم بعد المغرب. ما أبي اتصالات.')
  assert.match(first.question!, /الحي/)
  assert.match(first.question!, /سبليت/)
  assert.equal(first.draft.contact, 'private')
  const result = parseIntake('الفناتير، سبليت.', first.draft)
  assert.equal(result.question, undefined)
  assert.equal(result.draft.category, 'ac')
  assert.equal(result.draft.area, 'الفناتير')
  assert.match(result.summary, /سبليت/)
  assert.match(result.summary, /هواء حار/)
  assert.match(result.summary, /بعد المغرب/)
  assert.deepEqual(parseIntake('', result.draft).draft, result.draft)
  assert.equal(first.draft.area, undefined)
})

test('an ambiguous request stays a draft and an unrelated task does not overwrite it', () => {
  assert.match(parseIntake('وش سعر فني؟').question!, /الخدمة/)
  assert.ok(parseIntake('أبي فني مكيف وطباعة ٥٠ نسخة اليوم في الفناتير').question)
  const first = parseIntake('أبي فني تكييف في الدفي اليوم بحدود ٣٠٠')
  const second = parseIntake('طباعة ٤٠ نسخة في الفناتير بكرة حدي ١٠٠', first.draft)
  assert.match(second.question!, /نفصل/)
  assert.deepEqual(second.draft, first.draft)
})

test('resolves tomorrow in Riyadh when it is still the previous UTC day and does not roll on review', () => {
  const first = parseIntake(
    'أبي طباعة ٥٠ نسخة A4 ملون في الدفي بكرة الصباح',
    {},
    new Date('2026-12-30T21:01:00Z'),
  )
  assert.equal(first.question, undefined)
  assert.match(first.draft.when!, /1 يناير 2027/)
  assert.match(first.summary, /50 نسخة/)
  assert.match(first.summary, /A4/)
  assert.match(first.summary, /ملون/)
  const later = parseIntake('', first.draft, new Date('2027-01-01T00:00:00Z'))
  assert.equal(first.draft.when, later.draft.when)
})

test('print size, budget and phone are not a quantity and uncertain numbers require a choice', () => {
  const first = parseIntake('أبي طباعة A4 اليوم في الدفي ميزانيتي ٢٠٠ ريال جوالي ٠٥٥ ٥٥٥ ٥٥٥٥')
  assert.equal(first.draft.budget, 200)
  assert.match(first.question!, /كم نسخة/)
  assert.doesNotMatch(first.summary, /200|555/)
  const unclear = parseIntake('١٥ أو ٥٠ نسخة', first.draft)
  assert.match(unclear.question!, /كم نسخة/)
  const answer = parseIntake('۱۵', unclear.draft)
  assert.match(answer.summary, /15 نسخة/)
  assert.equal(answer.question, undefined)
  assert.match(parseIntake('أبي طباعة ٠ نسخة اليوم في الدفي').question!, /كم نسخة/)
})

test('an urgent request can keep private contact and budget', () => {
  const result = parseIntake('مكيف سبليت عطلان في الحويلات مستعجل اليوم ما أبي اتصال حدي ١٢٣ ريال')
  assert.equal(result.draft.urgent, true)
  assert.equal(result.draft.contact, 'private')
  assert.equal(result.draft.budget, 123)
  assert.doesNotMatch(result.summary, /123/)
})

test('the tow sample requires safety confirmation before review', () => {
  const first = parseIntake('أحتاج سطحة لسيارتي من الحويلات إلى الفناتير الآن')
  assert.match(first.question!, /آمن/)
  const response = parseIntake('نعم', first.draft)
  assert.equal(response.question, undefined)
  assert.equal(response.draft.area, 'الحويلات')
  assert.match(response.draft.details!, /إلى الفناتير/)
  assert.equal(response.draft.safe, true)
  assert.ok(parseIntake('', { ...response.draft, safe: false }).question)
  assert.match(parseIntake('أنا بمكان آمن أحتاج سطحة من الحويلات الآن').question!, /الوجهة/)
  assert.match(parseIntake('أنا بمكان آمن أحتاج سطحة إلى الفناتير الآن').question!, /من أي حي/)
  assert.ok(parseIntake('لا', first.draft).danger)
})

test('danger supersedes completeness, urgency and previous safe status, including in an edited form', () => {
  for (const message of [
    'السيارة تحترق',
    'مو بمكان آمن',
    'حادث وفيه إصابات',
    'المكيف يطلع دخان',
    'فيه خطر',
  ]) {
    const response = parseIntake(message, { category: 'tow', safe: true })
    assert.ok(response.danger, message)
    assert.deepEqual(response.draft, {})
  }
  assert.ok(
    parseIntake('', {
      category: 'tow',
      area: 'الحويلات',
      details: 'حادث إلى الدفي',
      when: 'الآن',
      safe: true,
    }).danger,
  )
})

test('sanitizes manual edits as well as free text and asks again if a required field becomes empty', () => {
  const details =
    'مكيف سبليت، ميزانيتي ١٠٠ ريال، رقمي +966 50-111-2222، اسمي محمد، شارع الأمير منزل ١٢، mail@example.test، https://example.test'
  const draft = { category: 'ac' as const, area: 'الحويلات', when: 'الآن', details }
  const result = parseIntake('', draft)
  assert.equal(result.question, undefined)
  assert.doesNotMatch(result.summary, /محمد|الأمير|example|966|100|12/)
  assert.match(result.summary, /سبليت/)
  assert.equal(sanitizeText('٠٥٥\u200f٤٤٤\u200c٣٣٢٢'), '')
  assert.equal(sanitizeText('27.123456, 49.234567'), '')
  assert.match(parseIntake('', { ...draft, area: '٠٥٥٤٤٤٣٣٢٢' }).question!, /الحي/)
})

test('a greeting is not a district and a negative call request keeps chat privacy', () => {
  const result = parseIntake('السلام عليكم، ما أبي يكلموني. أبي صيانة مكيف سبليت اليوم.')
  assert.equal(result.draft.area, undefined)
  assert.equal(result.draft.contact, 'private')
  assert.match(result.question!, /الحي/)
  const reply = parseIntake('في الجبيل حي الأندلس', result.draft)
  assert.equal(reply.draft.area, 'الاندلس')
  assert.equal(reply.draft.when, result.draft.when)
})

test('page count is preserved separately from the number of copies and zero cannot be submitted', () => {
  const first = parseIntake('أطبع ملف ٢٠ صفحة A4 وجهين في الدفي اليوم')
  assert.match(first.summary, /20 صفحة/)
  assert.match(first.question!, /كم نسخة/)
  const ready = parseIntake('٣ نسخ', first.draft)
  assert.equal(ready.question, undefined)
  assert.match(ready.summary, /3 نسخ/)
  assert.match(parseIntake('', { ...ready.draft, details: 'طباعة ٠ نسخة' }).question!, /كم نسخة/)
})

test('a tow follow-up can give the pickup alone without it becoming the destination', () => {
  const first = parseIntake('سيارتي تعطلت أبي سطحة الآن')
  const reply = parseIntake('نعم أنا بمكان آمن في الفناتير', first.draft)
  assert.equal(reply.draft.area, 'الفناتير')
  assert.match(reply.question!, /الوجهة/)
  const end = parseIntake('الدفي', reply.draft)
  assert.equal(end.question, undefined)
  assert.match(end.summary, /إلى الدفي/)
})
