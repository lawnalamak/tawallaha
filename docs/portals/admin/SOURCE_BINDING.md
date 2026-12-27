# إعدادات ربط مصدر الأحداث بأقل صلاحية (TA-ADMIN-16)

لم يُنشر شيء ولم يُنشأ مفتاح أو خدمة. هذا ما يلزم حين يقرر المالك التركيب. شكل الأحداث في `EVENTS.md`، والقراءة في `READ_BINDING.md`.

## ما يمنع الربط اليوم

| العائق | الدليل | من يزيله |
|---|---|---|
| **حسابان مختلفان.** اللوحة المنشورة (`wrangler.admin.routes.jsonc` على `release/admin-web`) في الحساب `15df…4436`، وواتساب الإنتاجي `tawallaha-wa-pilot` في `66e0…0f73`. ربط الخدمة الخاص لا يعبر الحسابات ([وثائق Cloudflare](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)). | ملفا النشر، وفحص `staging-check.mjs` | المالك: إتمام نقل واتساب إلى حساب اللوحة (`docs/partner-portal-launch.md` على `intelligence-engine`)، ثم ينشر القارئ فيه. |
| **المنتج مبني ولم يُركّب** (`intelligence-engine` من `71fc8f5`، انظر `docs/whatsapp-admin-events.md` هناك). مطفأ حتى يُضاف سطر `ADMIN_EVENTS` والسر `ADMIN_ID_KEY`. **لا يرسل وعد اكتمال**، فلا تظهر أعداد. | `parity.workerd.mjs` | المالك: السر والسطر. الوكيل الرئيسي: `coverage` (`EVENTS.md`، القسم ٦). |
| **المنشور أقدم.** `release/admin-web` عند TA-14، وعقد القراءة تغير في TA-15. | الفرعان | تُرقّى اللوحة والقارئ **معًا**. |

`tawallaha-wa-stage` في حساب اللوحة، لكنه معزول ولا يحمل محادثات؛ لا يُربط به لبيانات حقيقية. الربط بغير ربط الخدمة (عنوان عام ومفتاح) غير مبني، ويحتاج مفاتيح ومدخلًا عامًا.

متطلبات الفصل بين الحسابين وترتيبه، وسبب **عدم تشغيل الأحداث قبل اكتماله**: `ACCOUNT_SEPARATION.md`.

## المسار

```
tawallaha-wa-pilot ──ADMIN_EVENTS──▶ tawallaha-admin-read / AdminEvents ──▶ AdminIndex
tawallaha-admin    ──ADMIN_SOURCE──▶ tawallaha-admin-read / AdminRead   ──▶ AdminIndex
```

الثلاثة في **حساب Cloudflare واحد**.

## ما يُعطى لكل عامل، وحدوده

| العامل | يُضاف | يستطيع | لا يستطيع |
|---|---|---|---|
| واتساب | `services`: `ADMIN_EVENTS`، والسر `ADMIN_ID_KEY` (٣٢ حرفًا على الأقل، ينشئه المالك) | إرسال ملخّصات (`POST /v1/events`) | قراءة الفهرس أو اللوحة أو الحسابات |
| القارئ | `ADMIN_INDEX` وحده (`wrangler.admin-read.events.jsonc`)، واختياريًا المتغير `ADMIN_SOURCE_CHECK` | تخزين فهرسه وقراءته | **لمس تخزين واتساب**؛ لا عنوان له ولا أسرار |
| اللوحة | `services`: `ADMIN_SOURCE`، و`ADMIN_SOURCE_SERVES` | سؤال `AdminRead` | الكتابة في الفهرس |

عامل واتساب (`wrangler.tawallaha.jsonc`)، سطر واحد. `props.source` **إلزامي** ولا يُنسخ كما هو إلى عامل آخر (`EVENTS.md`، «هوية المصدر»):

```jsonc
"services": [{ "binding": "ADMIN_EVENTS", "service": "tawallaha-admin-read", "entrypoint": "AdminEvents",
               "props": { "source": "tawallaha-wa" } }]
```

اللوحة (`wrangler.admin.routes.jsonc` على فرع النشر):

```jsonc
"services": [{ "binding": "ADMIN_SOURCE", "service": "tawallaha-admin-read", "entrypoint": "AdminRead" }],
"vars": { "ADMIN_SOURCE_SERVES": "requests,users" }
```

لا `partners` ولا `requestDetail` في هذه المرحلة: لا يغذيهما الفهرس. لا مفتاح ولا عنوان ولا سر في أي من الأسطر.

**الشركاء لاحقًا** يحتاجون `wrangler.admin-read.jsonc`: يضيف `CHATS` إلى تخزين عامل واتساب. هذا الربط **يصل إلى كل كائنات المحادثة** وإن كان الكود يسأل الدليل وحده، فلا يُضاف إلا بقرار المالك. العامل هو نفسه، فالفهرس يبقى.

**على المنتج:** تعذر `AdminEvents` لا يؤخر رد العميل ولا يفشله؛ يُعاد الإرسال لاحقًا. لا يُرسل رقم أو اسم أو نص (`EVENTS.md`).

## الترتيب والتراجع

1. نشر القارئ: `npx wrangler deploy -c src/portals/admin/wrangler.admin-read.events.jsonc`. أول نشر ينشئ تخزين الفهرس.
2. سطرا اللوحة ونشرها. تقول الطلبات والأفراد «غير مربوط» دون رقم.
3. سطر واتساب والسر `ADMIN_ID_KEY` (`npx wrangler secret put`، قيمته لا تُكتب في ملف ولا محادثة). تظهر السجلات «قراءة جزئية» **دون أعداد**، والمنتج الحالي لا يعد بالاكتمال فتبقى كذلك. قبل أول حدث حقيقي: قرار مدة الاحتفاظ وتحديث `/privacy`.

التراجع: `ADMIN_SOURCE_SERVES` فارغ ونشر اللوحة (يكفي لإخفاء كل شيء)، ثم حذف سطر واتساب. السجلات تبقى في الفهرس.

## الفحص

من جذر المستودع، بعد تثبيت أدوات `ops/admin/README.md`:

```sh
node src/portals/admin/server/test/outage.workerd.mjs
git fetch origin intelligence-engine && wa="$(mktemp -d)" && git archive FETCH_HEAD server wrangler.tawallaha.jsonc wrangler.tawallaha-stage.jsonc shared/contracts/partner | tar -x -C "$wa"
node src/portals/admin/server/test/source.workerd.mjs "$wa"
```

- `outage.workerd.mjs`: تظهر الأرقام أولًا، ثم يُقطع الربط بكل طريقة، فلا يبقى رقم ولا صف ولا صفر.
- `source.workerd.mjs`: رسالتا عميل موقّعتان عبر مدخل واتساب **الحقيقي** حتى يصير عنده طلب، ثم ما يصل منه إلى اللوحة. الرمز `0`: منتج واتساب نفسه وصل. الرمز `2`: غير مبني أو غير معلن، والسبب مطبوع. الرمز `1`: خلل. النموذج وMeta وحدهما مقلّدان.
- `--stand-in`: منتج من ملف الاختبار حول `PilotChat` الحقيقي، لتشغيل بقية المسار قبل وجود منتجهم. **ليس دليلًا على منتج واتساب**، ويبقى الرمز `2`.

## فحص الحساب المرحلي (TA-ADMIN-17)

حساب تولاها المرحلي `15df3367034fd88059caf04758714436`، ومصدر واتساب فيه `tawallaha-wa-stage`. أمر واحد يقرأ الإعدادات من الفروع ولا يغيّر شيئًا:

```sh
git fetch origin release/admin-web intelligence-engine
node src/portals/admin/server/test/staging-check.mjs
```

افتراضيًا: ملف اللوحة والقارئ من `release/admin-web` (ملف القارئ لمصدر الأحداث إن كان على الفرع)، وملف `wrangler.tawallaha-stage.jsonc` وكود `intelligence-engine`. يمكن تبديل أي ملف: `--console` و`--reader` و`--source` (مسار أو `فرع:مسار`)، و`--source-ref` أو `--checkout` للكود، و`--account`.

| يرفض (`REJECT`) | يعدّه ناقصًا (`MISSING`) |
|---|---|
| حساب غير المرحلي في أي من الثلاثة | ملف بلا `account_id` |
| ربط من اللوحة أو القارئ بتخزين أو كود عامل آخر (ومنه `CHATS`)، أو أي مفتاح خارج العقد (`kv` و`r2` و`queues` و`env` و`tail_consumers`…) | غياب `ADMIN_SOURCE` أو `ADMIN_EVENTS` أو `ADMIN_INDEX` أو هجرته أو `nodejs_compat` |
| عنوان عام للوحة أو القارئ، أو سجلات مفعّلة، أو متغير غير `ADMIN_SOURCE_SERVES` للوحة و`ADMIN_SOURCE_CHECK` (`optional` أو `strict`) للقارئ (الأسرار في مخزنها)، أو `props.producer` ليس بالصيغة | `ADMIN_SOURCE_SERVES` لا يذكر `requests` و`users`، أو قارئ `strict` وربط بلا `props.producer` |
| مدخل خاطئ، أو طلب `partners` أو `requestDetail` في هذه المرحلة | كود اللوحة على فرع النشر يختلف عن الكود المفحوص |
| | مصدر لا يقبل رسالة موقّعة بإعداداته (فلا يخرج منه حدث) |

ثم يشغّل مسار الحدث ويطبع نتيجتين منفصلتين:

- **PRODUCER:** منتج `intelligence-engine` نفسه (يُشغَّل بمفتاح `ADMIN_ID_KEY` عشوائي للتشغيلة وحدها). يُعدّ موجودًا حين **يستعمل الكود** `ADMIN_EVENTS`، لا حين يُعلن الربط فقط. `NOT BUILT` أو `PASSED` أو `FAILED`.
- **STAND-IN:** منتج هذا المستودع، ولا يُشغّل إلا حين لا منتج لهم. نجاحه **لا يغيّر** نتيجة المنتج ولا يجعل الحكم «جاهز».

الرمز `0`: لا رفض ولا نقص، ومنتجهم وصل إلى اللوحة. `2`: الربط غير مكتمل. `1`: إعداد مرفوض أو فحص فشل.

مسار الحدث يعمل بإعدادات تجريبية على `server/wa/worker.ts` وكود هذا الفرع، ومحاكي Workers لا يعرف الحسابات.

### ما ينقص المرحلي اليوم (`release/admin-web` عند `7362f22`، `intelligence-engine` عند `fc8513c`)

1. **مرفوض:** ملف القارئ على فرع النشر هو قارئ دليل الشركاء (`CHATS` إلى `tawallaha-wa-pilot` في الحساب الآخر). يُستبدل بـ`wrangler.admin-read.events.jsonc`.
2. سطرا `ADMIN_SOURCE` و`ADMIN_SOURCE_SERVES` في ملف اللوحة، و`ADMIN_EVENTS` في ملف المرحلي.
3. `account_id` في ملف القارئ (يضيفه من يقرر النشر).
4. ترقية كود `release/admin-web` إلى TA-15 وما بعده.
5. **المصدر المرحلي نفسه:** `server/wa/stage.ts` معزول عمدًا ويجيب 503، فلن يخرج منه حدث مهما رُبط. يلزم من الوكيل الرئيسي مدخل تجريبي يشغّل المنتج على رقم مخصص، دون إضعاف عزل النقل.
6. السر `ADMIN_ID_KEY` في عامل واتساب المرحلي (لا يظهر في أي ملف، فلا يفحصه `staging-check.mjs`؛ يرفض فقط كتابته في ملف). المنتج نفسه مبني و`PASSED` بمفتاح تجريبي.

## إعدادات الاختبار المعزولة وفحص المطابقة (TA-ADMIN-18)

`src/portals/admin/server/test/isolated/`: ‏`console.jsonc` و`reader.jsonc`. للاختبار على الجهاز الذي يشغّله وحده، **ليست للنشر**: أسماء تنتهي بـ`-isolated`، ولا حساب ولا مسار ولا عنوان عام. القارئ فيه مدخل الأحداث وفهرسه فقط، **دون `CHATS`**. الفحص يبني العمّال من هذين الملفين كما هما.

```sh
git fetch origin intelligence-engine && wa="$(mktemp -d)" && git archive FETCH_HEAD server wrangler.tawallaha.jsonc wrangler.tawallaha-stage.jsonc shared/contracts/partner | tar -x -C "$wa"
node src/portals/admin/server/test/parity.workerd.mjs "$wa"
```

ثمانية عملاء مخترعين عبر مدخل واتساب الحقيقي، وصفحة من سجلين. منتجهم يبقى مطفأ دون `ADMIN_ID_KEY`، فيُعطى مفتاحًا عشوائيًا للتشغيلة وحدها لا يُكتب في ملف. **المرجع ما خزّنه `PilotChat` نفسه**، ويُقارن به ما تعرضه اللوحة:

| يُقارن | كيف |
|---|---|
| الترقيم | كل الصفحات بالمؤشرات إلى آخرها ثم رجوعًا، وتصاعديًا: لا تكرار ولا ناقص ولا ترتيب مختل. وإلغاء طلب ووصول آخر أثناء التصفح |
| السجلات | عدد الأفراد، وعدد الطلبات حسب موضعها (جدول الحالة في `READ_BINDING.md`، القسم ٤) |
| العدادات | `total` و`counts` والتصفية بالحالة، وأرقام الرئيسية: الطلبات، المفتوحة، المتعثرة، الجدد، النشطون، العروض، التوزيع، اليومي |

**دون وعد اكتمال** (حال منتجهم اليوم): تُقارن الصفحات كما يرسلها، ويُتحقق من أن لا عدد يظهر. ثم يرسل الفحص **وعدًا من عنده** ليقارن العدادات المبنية من أحداث منتجهم؛ هذا ليس وعد المنتج، والناتج يقول ذلك.

**نتيجة `71fc8f5` و`fc8513c`:** الصفحات مطابقة (4 للطلبات و4 للأفراد)، والعدادات مطابقة تحت وعد الفحص، ولا أعداد تظهر دونه. ولا يرسل المنتج `createdAt` للفرد ولا `firstResponseMs`، فلا يظهر «مستخدمون جدد» ولا «متوسط زمن الاستجابة» حتى مع الوعد.

النتيجتان منفصلتان: **PRODUCER** منتج `intelligence-engine` (`MATCHED` أو `MISMATCH` أو `NOT BUILT` أو `PAGES MATCH, NO COUNTERS SHOWN` إن لم يعد بالاكتمال)، و**STAND-IN** لا يُشغّل إلا حين لا منتج لهم، ولا يغيّر الحكم عليه. الرمز `0`: منتجهم مطابق كما هو. `2`: غير مبني أو بلا وعد اكتمال. `1`: اختلاف أو فشل.

حدّان: `contacting` و`awaiting_partner` يُعدّان مجموعة واحدة لأن المخزّن لا يفرق بينهما بوضوح. وجدول الحالة **مقترح**؛ إن اعتمد الوكيل الرئيسي غيره يُعدّل `parity-rules.mjs` معه.

## اللغات، واستعادة القارئ (TA-ADMIN-19)

```sh
app="$(mktemp -d)" && git fetch origin feature/personal-app && git archive FETCH_HEAD src/portals/personal | tar -x -C "$app"
node src/portals/admin/server/test/languages.workerd.mjs "$wa" "$app"
node src/portals/admin/server/test/recovery.workerd.mjs "$wa"
```

`$wa` كما في «الفحص» أعلاه. **اللغات:** قائمة تطبيق الأفراد تطابق قائمة اللوحة رمزًا واسمًا، وتحية بكل لغة عبر واتساب الحقيقي تصل بمنتجه وتجدها تصفية اللوحة. **الاستعادة:** يُقطع مدخل الأحداث ثم يعود، ويضيع الرد فيعيد المنتج الإرسال، ثم تُعاد كل الدفعات معكوسة: كل سجل مرة، ولا عدد دون وعد.

حدّ: لو أرسل منتج لاحق وعد اكتمال ثم انقطع، تبقى أعداده ظاهرة حتى ساعة (`COVERAGE_LASTS_MS`) وقد تكون متأخرة. المنتج الحالي لا يرسل وعدًا.

## انتقال المصدر بين حسابين (TA-ADMIN-20)

```sh
node src/portals/admin/server/test/transfer.workerd.mjs "$wa"
```

عامل واتساب الحقيقي مرتين، لكل منهما تخزينه، بالمفتاح نفسه، وتُنسخ المحادثات من الأول إلى الثاني مع تحويل معرّفاتها. يُرفض الثاني: لا ازدواج ولا كتابة فوق سجل ولا عدد، ويرى المالك السبب، ويبقى ما رُفض عند منتجه.

## اسم المصدر: الفحص المسبق، وحد الكشف وقت التشغيل (TA-ADMIN-21)

قبل أي نشر يضيف `ADMIN_EVENTS` أو يعدّله:

```sh
git fetch origin '+refs/heads/*:refs/remotes/origin/*'
node src/portals/admin/server/test/source-precheck.mjs [ملف لم يُحفظ بعد …]
```

يقرأ كل ملفات `wrangler` على الفروع المجلوبة وما تعطيه له (ومنها كتل `env`)، ولا يغيّر شيئًا.

| يرفض | التصحيح الذي يطبعه |
|---|---|
| ربط بلا `props.source` | السطر الذي يضاف، باسم العامل |
| اسم ليس بالصيغة | اسم بديل |
| اسم واحد لعاملين (بتغيير العامل أو الحساب أو البيئة) | تغيير اسم الذي **لم تُستورد منه أحداث**، لا المغذي للفهرس |
| ملف بلا `account_id`، أو لا يُقرأ | إضافته أو تصحيحه |
| `props.producer` ليس بالصيغة (TA-22) | تصحيحه أو حذفه |
| `props.producer` واحدة لعاملين: سطر منسوخ | حذفها من العامل الذي لم تُعلن له أصلًا |

عامل واحد باسمين، أو بهويتي منتج، في ملفين: ملاحظة لا رفض (نشر الآخر يوقف الاستيراد ولا يخلط). الرمز `0` سليم، `1` مرفوض، `2` **لا ملف يربط المدخل بعد فلم يُفحص شيء** (الحال اليوم). `staging-check.mjs` يرفض أيضًا اسمًا مشتركًا بين واتساب المرحلي والإنتاجي.

### ما يكشفه وقت التشغيل وما لا يكشفه

| الحالة | المنتج الحالي (لا يرسل `source`) | منتج يرسله (مقترح) | الفحص المسبق |
|---|---|---|---|
| ربط بلا اسم | يُرفض | يُرفض | يُرفض |
| اسم غير المثبت | يُرفض | يُرفض | — |
| **سطر منسوخ إلى عامل آخر** | `optional`: **لا يُكشف**، يتكرر الأشخاص (`identity.workerd.mjs`). `strict`: يُرفض كل ما لا يسمي نفسه | مع `props.producer`: يُرفض `mismatch` ولو كان الفهرس فارغًا | يُرفض إن كان الملفان أمامه |
| تغيّر مساحة التخزين أو `ADMIN_ID_KEY` والملف كما هو | `optional`: **لا يُكشف**. `strict`: يُرفض | يُرفض | لا يُكشف |
| إعداد عُدّل من لوحة Cloudflare، أو نُشر من ملف غير مجلوب | يُحكم عليه بما سبق | يُحكم عليه بما سبق | لا يراه |

تحسين ممكن غير مبني: رفض طلب معروف يصل باسم شخص آخر؛ يلتقط المحادثات المنقولة لا الجديدة.

## تشغيل الوضع الصارم (TA-ADMIN-22)

**لم يُفعَّل شيء.** الترتيب حين يقرر المالك، دون فقد حدث:

1. الوكيل الرئيسي يضيف سطر `source` إلى المنتج (`EVENTS.md`، «العقد المقترح»). القارئ على `optional`، فلا يتغير شيء.
2. `ADMIN_SOURCE_CHECK: "strict"` على القارئ. تُرفض الأحداث بـ`unconfirmed` وتبقى عند المنتج، ويرى المالك الهوية المعروضة.
3. بعد التأكد أن المرسل هو العامل المقصود: `"producer": "<المعروضة>"` في `props` على سطر `ADMIN_EVENTS`، ونشر عامل واتساب. يصل المحتفظ به من نفسه.

```jsonc
"services": [{ "binding": "ADMIN_EVENTS", "service": "tawallaha-admin-read", "entrypoint": "AdminEvents",
               "props": { "source": "tawallaha-wa", "producer": "sr_…24…" } }]
```

**التفعيل قبل الخطوة 1 يوقف الاستيراد كله** (`missing`). التراجع: `optional` على القارئ. لا تُرجِع المنتج إلى نسخة لا ترسل `source` بعد أن ثُبّتت هويته. تغيير `ADMIN_ID_KEY` أو رقم واتساب يغيّر الهوية فيوقف الاستيراد؛ ليس له قبول آلي.

```sh
node src/portals/admin/server/test/identity.workerd.mjs "$wa"
node src/portals/admin/server/test/producer.workerd.mjs "$wa"
```
