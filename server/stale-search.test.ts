// A day, hour, count, colour or size the customer has since changed must not be searched again, and
// what still stands must. The query is what a model that forgot the change would write. All wording
// is made up. Each case compares the whole query, so removing too much fails as surely as too little.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withoutStale } from './intelligence/quality/stale-search.js'

type Case = [name: string, turns: string[], query: string, expected: string]

const changed: Case[] = [
  // Days
  ['a day, Saudi', ['أبي كهربائي بكرة', 'لا خلها الأحد'], 'كهربائي بكرة الأحد', 'كهربائي الأحد'],
  [
    'a weekday, Egyptian',
    ['عايز سباك يوم الخميس', 'لأ خليها الجمعة أحسن'],
    'سباك يوم الخميس الجمعة',
    'سباك الجمعة',
  ],
  [
    'tomorrow turned down, Syrian',
    ['بدي حدا ينضف البيت بكرا', 'لا مو بكرا، بعد بكرا'],
    'تنظيف بيت بكرا بعد بكرا',
    'تنظيف بيت بعد بكرا',
  ],
  [
    'a day, English',
    ['I need a photographer on Friday', 'make it Saturday instead'],
    'photographer Friday Saturday',
    'photographer Saturday',
  ],
  [
    'others prefer a day',
    ['أبي ملعب يوم الأربعاء', 'العيال يبون الجمعة'],
    'ملعب الأربعاء الجمعة',
    'ملعب الجمعة',
  ],
  // Hours and parts of the day
  [
    'a part of the day',
    ['أبي فني مكيفات العصر', 'خله الصبح'],
    'فني مكيفات العصر الصبح',
    'فني مكيفات الصبح',
  ],
  [
    'an hour, Sudanese',
    ['دايرين سمكري الساعة ٤', 'لا، خليها الساعة ٦'],
    'سمكري الساعة 4 الساعة 6',
    'سمكري الساعة 6',
  ],
  [
    'an hour refused after naming it',
    ['أبي توصيل العصر', 'العصر ما يناسبني، بعد المغرب'],
    'توصيل العصر بعد المغرب',
    'توصيل بعد المغرب',
  ],
  [
    'the hour changes and the day stays',
    ['أبي نجار بكرة الظهر', 'خلها بعد العشاء'],
    'نجار بكرة الظهر بعد العشاء',
    'نجار بكرة بعد العشاء',
  ],
  // Counts
  ['a bare new count', ['أبي أنقل ٣ غرف', 'صاروا ٤'], 'نقل 3 غرف 4', 'نقل غرف 4'],
  ['a count, Egyptian', ['عايز ٢٠ كرسي للإيجار', 'خليهم ٥٠'], 'إيجار كرسي 20 50', 'إيجار كرسي 50'],
  [
    'nights, Jordanian',
    ['بدي فندق ليلتين', 'صاروا خمس ليالي'],
    'فندق ليلتين خمس ليالي',
    'فندق خمس ليالي',
  ],
  [
    'people, English',
    ['We are 2 people for the desert trip', 'sorry, we are 6 people now'],
    'desert trip 2 people 6 people',
    'desert trip 6 people',
  ],
  ['days become a week', ['أبي عامل لمدة يومين', 'خلها أسبوع'], 'عامل يومين أسبوع', 'عامل أسبوع'],
  [
    'offices counted by a dual',
    ['أبي تأثيث لمكتبين', 'لا، صاروا خمسة مكاتب'],
    'تأثيث لمكتبين خمسة مكاتب',
    'تأثيث خمسة مكاتب',
  ],
  // Colours
  ['a colour', ['أبي سيراميك أبيض', 'لا، رمادي أحسن'], 'سيراميك أبيض رمادي', 'سيراميك رمادي'],
  [
    'a colour turned down, Egyptian',
    ['عايزة فستان احمر', 'بلاش الأحمر، خليه كحلي'],
    'فستان احمر كحلي',
    'فستان كحلي',
  ],
  ['a colour, Syrian', ['بدي برداي بيج', 'غيرها لون زيتي'], 'برداي بيج زيتي', 'برداي زيتي'],
  [
    'a colour, English',
    ['looking for a black leather bag', 'actually brown is better'],
    'black brown leather bag',
    'brown leather bag',
  ],
  ['a colour only refused', ['أبي كنب', 'مو أبيض لو سمحت'], 'كنب أبيض', 'كنب'],
  ['a colour said on its own', ['أبي ستارة رمادية', 'بيج'], 'ستارة رمادية بيج', 'ستارة بيج'],
  ['back to the first colour', ['أبي كنب أسود', 'لا بيج', 'لا رجعها أسود'], 'كنب أسود بيج', 'كنب أسود'],
  // Sizes
  ['a garment size', ['أبي ثوب مقاس ٥٦', 'غلطت، مقاسي ٥٨'], 'ثوب مقاس 56 58', 'ثوب مقاس 58'],
  ['a letter size', ['أبي تيشيرت مقاس M', 'خله XL'], 'تيشيرت M XL', 'تيشيرت XL'],
  ['big to medium, Egyptian', ['عايز كيكة كبيرة', 'لا خليها وسط'], 'كيكة كبيرة وسط', 'كيكة وسط'],
  ['a measured size, Gulf', ['ابي شاشة ٥٥ بوصة', 'خلها ٦٥'], 'شاشة 65 بوصة 55', 'شاشة 65 بوصة'],
  ['an area', ['أبي مستودع ٣٠٠ متر', 'طلع ما يكفي، خله ٦٠٠'], 'مستودع 300 متر 600', 'مستودع متر 600'],
  ['a colour that begins like «and»', ['أبي كوشة بيضاء', 'خلها وردي'], 'كوشة بيضاء وردي', 'كوشة وردي'],
  ['down to one', ['أبي ٣ كراسي', 'لا خلها واحد'], 'كرسي واحد 3', 'كرسي واحد'],
  ['tomorrow, Gulf', ['ابي سباك باجر', 'خله الأحد'], 'سباك باجر الأحد', 'سباك الأحد'],
  ['today, Egyptian', ['عايز دليفري النهارده', 'لأ خليها بكرة'], 'دليفري النهارده بكرة', 'دليفري بكرة'],
  ['two, Egyptian', ['عايز اتنين سرير', 'خليهم تلاته'], 'سرير اتنين تلاته', 'سرير تلاته'],
  ['extra large', ['أبي قميص مقاس اكس لارج', 'لا ميديم'], 'قميص اكس لارج ميديم', 'قميص ميديم'],
  ['any colour but', ['أبي جوال أزرق', 'أي لون غير الأزرق'], 'جوال أزرق', 'جوال'],
  ['only two after all', ['أبي ٥ كراسي', 'لا بس اثنين'], 'كرسي 5 اثنين', 'كرسي اثنين'],
  ['one instead of another', ['أبي ٥ طاولات', 'خليها ٣ بدل ٥'], 'طاولات 5 3', 'طاولات 3'],
  [
    'next week',
    ['أبي كوشة للخميس', 'لا خلها الأسبوع الجاي'],
    'كوشة الخميس الأسبوع الجاي',
    'كوشة الأسبوع الجاي',
  ],
  [
    'brought forward',
    ['أبي سطحة الساعة ٤', 'قدمها ساعة، الساعة ٣'],
    'سطحة الساعة 4 الساعة 3',
    'سطحة الساعة 3',
  ],
  [
    'the size came out small',
    ['أبي فستان مقاس ٤٠', 'طلع صغير عطوني ٤٢'],
    'فستان مقاس 40 42',
    'فستان مقاس 42',
  ],
  [
    'the named day is taken',
    ['أبي استراحة الخميس', 'الخميس محجوز عندي، خلها الجمعة'],
    'استراحة الخميس الجمعة',
    'استراحة الجمعة',
  ],
  [
    'old and new hour side by side',
    ['أبي توصيل العصر', 'العصر ما أقدر، بعد ٩ الليل'],
    'توصيل العصر ٩ الليل',
    'توصيل ٩ الليل',
  ],
  [
    'a bare figure after a comma',
    ['أبي مستودع ٢٠٠ متر', 'طلعت البضاعة أكثر، ٥٠٠'],
    'مستودع 500 200',
    'مستودع 500',
  ],
  ['only the old figure goes', ['أبي ٥٠ منيو', 'خلها ١٥٠'], 'منيو 150 50', 'منيو 150'],
  [
    'a prayer time in English',
    ['I need an electrician tomorrow afternoon', 'no, make it after Isha'],
    'electrician tomorrow afternoon Isha',
    'electrician tomorrow Isha',
  ],
  [
    'a couple of, then five',
    ['I need wiring for a couple of offices', "no, it's five offices now"],
    'wiring couple offices five',
    'wiring offices five',
  ],
  // Another request
  ['the request before', ['أبي كوشة ذهبي يوم الخميس', 'طلب ثاني، أبي سباك'], 'سباك الخميس ذهبي', 'سباك'],
]

const stands: Case[] = [
  ['two items, two colours', ['أبي عباية سوداء وطرحة بيج'], 'عباية سوداء طرحة بيج', ''],
  [
    'a second item with its colour',
    ['أبي كنب رمادي', 'وأبي معه طاولة بيضاء'],
    'كنب رمادي طاولة بيضاء',
    '',
  ],
  ['either colour', ['أبي فستان أحمر', 'أو كحلي ما يفرق'], 'فستان أحمر كحلي', ''],
  ['more of the same', ['أبي ٣ مكيفات', 'وبعد مكيفين للمجلس'], 'مكيفات 3 مكيفين المجلس', ''],
  ['a range of days', ['أبي قاعة من الخميس إلى السبت'], 'قاعة الخميس السبت', ''],
  ['a second day', ['أبي ملعب يوم الخميس', 'والجمعة بعد'], 'ملعب الخميس الجمعة', ''],
  ['a greeting sets no hour', ['صباح الخير، أبي سباك العصر', 'يعطيك العافية'], 'سباك العصر', ''],
  ['a price limit is not a new count', ['أبي ٥٠ منيو', 'أقل من ٢٠٠ ريال لو تقدر'], 'منيو 50', ''],
  ['a district named like a colour', ['أبي دهان بحي الحمراء', 'خل الصبغ أبيض'], 'دهان الحمراء أبيض', ''],
  ['a model number', ['أبي ٢٤ كرسي', 'خلهم ٣٠'], 'كرسي 30 جوال S24', ''],
  ['asking about another colour', ['أبي عباية سوداء', 'وفيه منها بيج؟'], 'عباية سوداء بيج', ''],
  [
    'two hours for two steps',
    ['أبي أستلم الساعة ٤', 'والتركيب الساعة ٦'],
    'استلام الساعة 4 تركيب الساعة 6',
    '',
  ],
  ['the count restated', ['أبي شقة ٣ غرف', 'لا خلها بالملز، ٣ غرف لازم'], 'شقة 3 غرف الملز', ''],
  ['the national day', ['أبي ثوب لليوم الوطني', 'خله أبيض'], 'ثوب لليوم الوطني أبيض', ''],
  ['an area is not the old budget', ['أبي أرض بحدود ٣٠٠ الف', 'خلها ٦٠٠'], 'أرض 600 300000', ''],
  ['a fallback day', ['أبي سباك اليوم', 'لو ما قدر خلها بكرة'], 'سباك اليوم بكرة', ''],
  ['what happened today', ['أبي سباك بكرة', 'صار عندي تسريب من اليوم'], 'سباك تسريب بكرة اليوم', ''],
  ['a floor number', ['أبي شقة ٣ غرف', 'خلها الدور ٢'], 'شقة 3 غرف الدور 2', ''],
  ['one item of two changes', ['أبي ٢ بيتزا و٣ برجر', 'خلها ٤ برجر'], 'بيتزا 2 برجر 4', ''],
  ['a day to remember', ['أبي مكيف أبيض', 'لا تنسى الضمان'], 'مكيف أبيض ضمان', ''],
  ['downtown is no size', ['أبي محل كبير', 'خله في وسط البلد'], 'محل كبير وسط البلد', ''],
  ['the past is no new day', ['أبي سباك اليوم', 'الماسورة صارت تسرب من أمس'], 'سباك تسريب اليوم', ''],
  ['it started leaking', ['أبي سباك بكرة', 'الماسورة صارت تسرب اليوم'], 'سباك تسريب بكرة', ''],
  ['a second room', ['أبي دهان أبيض للصالة', 'وغرفة النوم خلها بيج'], 'دهان أبيض صالة بيج غرفة نوم', ''],
  [
    'a second room without «and»',
    ['أبي دهان أبيض للصالة', 'غرفة النوم خلها بيج'],
    'دهان أبيض صالة بيج غرفة نوم',
    '',
  ],
  ['a married couple', ['flat for a couple', 'make it 5 rooms'], 'flat couple 5 rooms', ''],
  [
    'an apostrophe is no size',
    ['I need a shirt size M', "make it blue, it's for work"],
    'shirt M blue work',
    '',
  ],
  ['another thing counted', ['أبي شقة ٣ غرف', 'خلها دورين'], 'شقة 3 غرف دورين', ''],
  [
    'an hour with the number of an old count',
    ['أبي ٣ عمال', 'صاروا ٤', 'يجون الساعة ٣'],
    'عمال 4 الساعة 3',
    '',
  ],
  ['a refinement', ['أبي مكيف سبليت', 'يكون ٢٤ ألف وحدة'], 'مكيف سبليت 24000 وحدة', ''],
  ['a colour and a size together', ['أبي سجادة كبيرة', 'ولونها بيج'], 'سجادة كبيرة بيج', ''],
]

for (const [name, turns, query, expected] of changed)
  test(`changed: ${name}`, () => assert.equal(withoutStale(query, turns), expected))
for (const [name, turns, query] of stands)
  test(`stands: ${name}`, () => assert.equal(withoutStale(query, turns), query))
