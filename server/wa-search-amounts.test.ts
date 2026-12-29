import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groundedQuery } from './intelligence/quality/grounded-query.js'
import { currentSearch } from './intelligence/quality/search-amounts.js'

const flat = 'أبغى استوديو في الهفوف بحدود ١٨ ألف'
const cases: [string, string[], string, string][] = [
  [
    'a second request in the same city',
    [flat, 'وأبي مكتب في الهفوف'],
    'مكتب في الهفوف 18 ألف',
    'مكتب في الهفوف',
  ],
  [
    'a later detail of that second request',
    [flat, 'وأبي مكتب في الهفوف', 'مفروش'],
    'مكتب مفروش 18 ألف',
    'مكتب مفروش',
  ],
  ['refining the first request', [flat, 'يكون مفروش'], 'استوديو مفروش 18 ألف', 'استوديو مفروش 18 ألف'],
  [
    'the same value repeated for the second request',
    [flat, 'وأبي مكتب في ينبع بحدود ١٨ ألف'],
    'مكتب ينبع 18 ألف',
    'مكتب ينبع 18 ألف',
  ],
  [
    'returning to the first request',
    [flat, 'وأبي مكتب في ينبع', 'نرجع للاستوديو'],
    'استوديو الهفوف 18 ألف',
    'استوديو الهفوف 18 ألف',
  ],
  [
    'superseding a standalone thousand',
    ['شقة بحدود ألف', 'خلها بحدود ١٨ ألف'],
    'شقة 18 ألف',
    'شقة 18 ألف',
  ],
  [
    'changing a written amount',
    ['بيت بحدود ثلاثة وعشرين ألف', 'خلها بحدود أربعين ألف'],
    'بيت ثلاثة وعشرين ألف أربعين ألف',
    'بيت أربعين ألف',
  ],
  [
    'a number and a multiplier from different turns',
    ['ثلاجة ١٨ قدم', 'ميزانيتي ألف'],
    'ثلاجة 18 ألف',
    '',
  ],
  [
    'a quantity and a new amount',
    ['ثلاجة ١٨ قدم', 'ميزانيتي ألف'],
    'ثلاجة 18 قدم ألف',
    'ثلاجة 18 قدم ألف',
  ],
  ['a cancelled budget', [flat, 'بدون ميزانية'], 'استوديو 18 ألف', 'استوديو'],
]
for (const [name, turns, query, expected] of cases)
  test('scaled search amount: ' + name, () => assert.equal(currentSearch(query, turns), expected))

test('a city or a number word cannot be discarded as a missing adjective', () => {
  const said = new Set('أبي شقق للإيجار في خميس مشيط أربعين ألف'.split(' '))
  assert.equal(groundedQuery('شقق للإيجار في أبو ظبي', said, []), undefined)
  assert.equal(groundedQuery('شقق للإيجار في خميس مشيط تسعين ألف', said, []), undefined)
  assert.equal(
    groundedQuery('أفضل شقق للإيجار في خميس مشيط أربعين ألف', said, []),
    'شقق للإيجار في خميس مشيط أربعين ألف',
  )
})

const revisions: [string[], string, string][] = [
  [
    ['أبي طيران من الدمام لإسطنبول', 'لا، تبليسي'],
    'طيران من الدمام لإسطنبول تبليسي',
    'طيران من الدمام تبليسي',
  ],
  [['أبي كهربائي في القنفذة', 'آسف قصدي القويعية'], 'كهربائي القويعية القنفذة', 'كهربائي القويعية'],
  [['أبي سباك في المجمعة', 'لا، للاستراحة برماح'], 'سباك برماح المجمعة', 'سباك برماح'],
  [['أبي كنب قماش', 'خله جلد'], 'كنب قماش جلد', 'كنب جلد'],
  [['أبي كنب قماش', 'خله جلد أو قماش'], 'كنب قماش جلد', 'كنب قماش جلد'],
  [['أبي كنب قماش', 'فيه جلد؟'], 'كنب قماش جلد', 'كنب قماش جلد'],
  [['أبي مطبخ خشب', 'أبي بعد زجاج'], 'مطبخ خشب زجاج', 'مطبخ خشب زجاج'],
  [['أبي مكيف سبليت', 'لا أبي شباك'], 'مكيف سبليت شباك', 'مكيف شباك'],
  [['أبي شقة للإيجار', 'خلها فيلا'], 'فيلا شقة للإيجار', 'فيلا للإيجار'],
  [
    ['أبي مكتب ترجمة ألماني', 'الجهة تبي فرنسي مو ألماني'],
    'مكتب ترجمة فرنسي ألماني',
    'مكتب ترجمة فرنسي',
  ],
  [['ديكور بـ١٥ ألف'], 'ديكور بـ15 ألف', 'ديكور بـ15 ألف'],
  [['ديكور بـ١٥ ألف', 'أقدر أوصل ٢٥ ألف'], 'ديكور 15 ألف 25 ألف', 'ديكور 25 ألف'],
  [['ديكور بـ١٥ ألف'], 'ديكور X15 ألف', ''],
]
for (const [turns, query, expected] of revisions)
  test('search constraints: ' + turns.join(' → ') + ' / ' + query, () =>
    assert.equal(currentSearch(query, turns), expected),
  )

const corrections: [string[], string, string][] = [
  [['أبي قماش قطيفة', 'بدلها وردي مو قطيفة'], 'قماش وردي مو قطيفة قطيفة', 'قماش وردي'],
  [['أبي محل عسل', 'نبي تمر مو عسل', 'رجعها عسل أبي عسل'], 'محل عسل', 'محل عسل'],
  [['أبي محل عسل', 'مو عسل؟'], 'محل عسل', 'محل عسل'],
  [['أبي أصلي', 'الأصلي غالي، عادي تجاري'], 'أصلي تجاري', 'تجاري'],
  [['ميزانيتي ١٥ ألف', 'أقدر أوصل ٢٥ ألف'], '25 ألف 15', '25 ألف'],
  [['١٥ جهاز بحدود ١٥ ألف', 'أقدر أوصل ٢٥ ألف'], '15 جهاز 25 ألف', '15 جهاز 25 ألف'],
]
for (const [turns, query, expected] of corrections)
  test('corrected search: ' + turns.join(' → '), () =>
    assert.equal(currentSearch(query, turns), expected),
  )
