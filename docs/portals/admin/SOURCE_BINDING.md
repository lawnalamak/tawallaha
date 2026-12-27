# إعدادات ربط مصدر الأحداث بأقل صلاحية (TA-ADMIN-16)

لم يُنشر شيء ولم يُنشأ مفتاح أو خدمة. هذا ما يلزم حين يقرر المالك التركيب. شكل الأحداث في `EVENTS.md`، والقراءة في `READ_BINDING.md`.

## ما يمنع الربط اليوم

| العائق | الدليل | من يزيله |
|---|---|---|
| **حسابان مختلفان.** اللوحة المنشورة (`wrangler.admin.routes.jsonc` على `release/admin-web`) في الحساب `15df…4436`، وواتساب الإنتاجي `tawallaha-wa-pilot` في `66e0…0f73`. ربط الخدمة الخاص لا يعبر الحسابات ([وثائق Cloudflare](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)). | الملفان، وفحص `source.workerd.mjs --console` | المالك: إتمام نقل واتساب إلى حساب اللوحة (`docs/partner-portal-launch.md` على `intelligence-engine`)، ثم ينشر القارئ فيه. |
| **لا منتج.** لا شيء في `intelligence-engine` يرسل إلى `AdminEvents`. | `source.workerd.mjs` يخرج بالرمز 2 | الوكيل الرئيسي (`EVENTS.md`، الأقسام ١ إلى ٦). |
| **المنشور أقدم.** `release/admin-web` عند TA-14، وعقد القراءة تغير في TA-15. | الفرعان | تُرقّى اللوحة والقارئ **معًا**. |

`tawallaha-wa-stage` في حساب اللوحة، لكنه معزول ولا يحمل محادثات؛ لا يُربط به لبيانات حقيقية. الربط بغير ربط الخدمة (عنوان عام ومفتاح) غير مبني، ويحتاج مفاتيح ومدخلًا عامًا.

## المسار

```
tawallaha-wa-pilot ──ADMIN_EVENTS──▶ tawallaha-admin-read / AdminEvents ──▶ AdminIndex
tawallaha-admin    ──ADMIN_SOURCE──▶ tawallaha-admin-read / AdminRead   ──▶ AdminIndex
```

الثلاثة في **حساب Cloudflare واحد**.

## ما يُعطى لكل عامل، وحدوده

| العامل | يُضاف | يستطيع | لا يستطيع |
|---|---|---|---|
| واتساب | `services`: `ADMIN_EVENTS` | إرسال ملخّصات (`POST /v1/events`) | قراءة الفهرس أو اللوحة أو الحسابات |
| القارئ | `ADMIN_INDEX` وحده (`wrangler.admin-read.events.jsonc`) | تخزين فهرسه وقراءته | **لمس تخزين واتساب**؛ لا عنوان له ولا متغيرات ولا أسرار |
| اللوحة | `services`: `ADMIN_SOURCE`، و`ADMIN_SOURCE_SERVES` | سؤال `AdminRead` | الكتابة في الفهرس |

عامل واتساب (`wrangler.tawallaha.jsonc`)، سطر واحد:

```jsonc
"services": [{ "binding": "ADMIN_EVENTS", "service": "tawallaha-admin-read", "entrypoint": "AdminEvents" }]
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
3. سطر واتساب مع المنتج. تظهر السجلات «قراءة جزئية» دون أعداد إلى أن يعد المنتج بالاكتمال.

التراجع: `ADMIN_SOURCE_SERVES` فارغ ونشر اللوحة (يكفي لإخفاء كل شيء)، ثم حذف سطر واتساب. السجلات تبقى في الفهرس.

## الفحص

من جذر المستودع، بعد تثبيت أدوات `ops/admin/README.md`:

```sh
node src/portals/admin/server/test/outage.workerd.mjs
git fetch origin intelligence-engine && wa="$(mktemp -d)" && git archive FETCH_HEAD server wrangler.tawallaha.jsonc shared/contracts/partner | tar -x -C "$wa"
node src/portals/admin/server/test/source.workerd.mjs "$wa" [--console <ملف نشر اللوحة>]
```

- `outage.workerd.mjs`: تظهر الأرقام أولًا، ثم يُقطع الربط بكل طريقة، فلا يبقى رقم ولا صف ولا صفر.
- `source.workerd.mjs`: رسالتا عميل موقّعتان عبر مدخل واتساب **الحقيقي** حتى يصير عنده طلب، ثم ما يصل منه إلى اللوحة. الرمز `0`: منتج واتساب نفسه وصل. الرمز `2`: غير مبني أو محجوب، والسبب مطبوع. الرمز `1`: خلل. النموذج وMeta وحدهما مقلّدان.
- `--stand-in`: منتج من ملف الاختبار حول `PilotChat` الحقيقي، لتشغيل بقية المسار قبل وجود منتجهم. **ليس دليلًا على منتج واتساب**، ويبقى الرمز `2`.
