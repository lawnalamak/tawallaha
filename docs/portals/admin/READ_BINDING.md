# عقد ربط القراءة: الطلبات والأفراد والشركاء (TA-ADMIN-09، محدث في 10)

المطلوب من الوكيل الرئيسي: **مصادر قراءة** تحقق واجهة `Sources` في `src/portals/admin/server/ports.ts`. طبقة الإدارة جاهزة بعدها: تتحقق من كل حقل، وتنقّح الهوية، وتفرض الصلاحيات، وتقسّم الصفحات. لا تعدّل الإدارة واتساب ولا تقرأ تخزينه بنفسها.

مراجع الكود هنا من `intelligence-engine` عند `3b0a67d`، وقُرئت فقط، ولم تتغير `worker.ts` و`quotes.ts` و`network.ts` حتى `f679d60`. **الربط غير منفذ ولم يُختبر على بيانات حقيقية.**

## ١) ما يُسلَّم

```ts
sources: {
  requests?: () => Promise<{ rows: RequestRow[]; asOf: number; since: number }>
  users?:    () => Promise<{ rows: UserRow[];    asOf: number; since: number }>
  partners?: () => Promise<{ rows: PartnerRow[]; asOf: number; since: number }>
  requestDetail?: (id: string) => Promise<RequestExtras>
}
```

الأنواع في `shared/contracts/admin/records.ts`.

| القاعدة | التفصيل |
|---|---|
| حقل لا يعرفه المصدر | **يُترك** (`undefined`). لا `0` ولا نص فارغ ولا تخمين. |
| قسم تفاصيل لا يعرفه | يُترك. `[]` تعني «لا يوجد فعلًا». |
| `asOf` | وقت صحة اللقطة (ميلي ثانية). |
| `since` | السجلات كاملة من هذا الوقت. `0` = كل التاريخ. مصدر يبدأ اليوم يضع وقت بدايته، لا `0`. |
| القائمة | تُعاد **كاملة**؛ التقسيم والبحث والفرز في خادم الإدارة. |
| المهلة | ٥ ثوانٍ افتراضيًا (`sourceTimeoutMs`). |
| حقل زائد على العقد | يُسقط قبل الخروج من الخادم. |
| حقل بنوع خاطئ، أو معرّف مكرر أو غير معتم | **المصدر كله** يصبح «غير متاح» (503). لا يُعرض نصف مصدر. |
| بلا مصدر | 503 `not_connected`، ويُغلق رابط الشاشة مع السبب. |
| `requestDetail` | يستلم المعرّف المشتق، فعلى المصدر حفظ المقابلة. غيابه أو تعثره لا يغلق الطلب: يُعرض الملخّص مع `detail: 'not_connected'` أو `'failed'`. |
| القيم المحصورة | `status` و`priority` للطلب، و`status` للفرد، و`status` و`kind` للشريك: القيم المكتوبة في العقد فقط. غيرها = مصدر معيب. |

## ٢) المعرّفات

المعرّف يخرج كما هو، فلا يجوز أن يكون رقم هاتف أو اسم محادثة (`idFromName`) أو رمز رابط. الخادم يقبل `^[A-Za-z][A-Za-z0-9_-]{0,63}$` ويرفض ما فيه ٨ أرقام متتالية أو ٣٢ خانة ست عشرية.

المقترح: بادئة + أول ٢٤ خانة من `HMAC-SHA-256(مفتاح خادم, هوية المحادثة)` مكتوبة بالأحرف `a`–`p` (مثل `rq_` و`us_` و`pt_`). **لا تستخدم تجزئة بلا مفتاح**: أرقام الهواتف قليلة بحيث تُستعاد بالتجربة. ولا تشتق المعرّف من `token` أو `code` أو `nonce` أو `ticket`.

## ٣) الفهرس المفقود (أهم نقص)

لكل محادثة كائن دائم مستقل (`server/wa/worker.ts`، مفتاح `thread`)، ولا يوجد ما يسرد المحادثات أو الطلبات. فلا يمكن بناء `requests()` ولا `users()` من التخزين الحالي. يلزم **سجل ملخّص** يكتبه خادم واتساب عند كل تغيّر حالة، بحقول الجداول التالية فقط، دون رسائل أو أرقام.

وقيود الاحتفاظ الحالية تحدد معنى `since`:

- `prune()` يحذف `collection` عند `expires` (ست ساعات بعد الإنشاء)، و`proposal` عند `until`.
- إلغاء الطلب يحذفه، فلا يبقى طلب «ملغى».
- المحادثة تُحذف بعد ٢٤ ساعة من آخر رسالة واردة (عدا الحساب).

إما أن يحتفظ السجل بالملخّص بعد الحذف (قرار خصوصية للمالك)، أو يكون `since` = أقدم ما يغطيه فعلًا.

## ٤) الحقول ومصدر كل حقل

الحالة: **موجود** = قيمة مخزّنة تكفي. **مشتق** = تُحسب من المخزّن. **ناقص** = لا مصدر؛ يُترك.

### الطلب `RequestRow`

| الحقل | الحالة | المصدر |
|---|---|---|
| `id` * | مشتق | HMAC (القسم ٢). |
| `status` * | مشتق | الجدول أدناه. |
| `userId` | مشتق | HMAC للمحادثة. |
| `createdAt` | مشتق | `collection.expires − 6h` (`quotes.ts` و`network.ts`). لا يُخزَّن وقت الإنشاء؛ الأدق أن يكتبه السجل. |
| `updatedAt` / `completedAt` | ناقص | يكتبه السجل عند تغيّر الحالة. |
| `category` / `city` | ناقص | ليسا على الطلب. |
| `language` | موجود | `collection.language` أو `proposal.language`. |
| `need` | موجود | `collection.summary` أو `proposal.summary` فقط (ما وافق عليه العميل). **ممنوع** `history` و`pending`. |
| `offersCount` | موجود | عدد `collection.offers` غير المسحوبة. `0` هنا صحيح. |
| `priority` / `assigneeId` / `firstResponseMs` / `costUsd` / `retries` / `version` | ناقص | |
| `stuckReason` / `suggestedAction` / `attentionSince` | ناقص | تظهر في «يحتاج تدخلًا». |

اشتقاق الحالة (مقترح، يعتمده الوكيل الرئيسي):

| المخزّن | `status` |
|---|---|
| `proposal` | `awaiting_approval` |
| `collection` بلا عروض والدعوات `pending` | `contacting` ثم `awaiting_partner` |
| عروض غير مسحوبة | `offers_received` |
| `appointment.stage`: `review` / `waiting` / `confirmed` | `awaiting_approval` / `awaiting_partner` / `coordinated` |
| `working` أو `reported` / `complete` / `disputed` | `in_progress` / `completed` / `stuck` |

إن وُجد `assigneeId` لبعض الطلبات فغيابه عن غيرها يعني «غير مسند». وإن لم يُرسل لأي طلب عُرض «—».

### الفرد `UserRow`

| الحقل | الحالة | المصدر |
|---|---|---|
| `id` * | مشتق | HMAC للمحادثة. نفسه في `RequestRow.userId`. |
| الاسم | لا يُرسل | `UserRow` بلا حقل اسم. لا يخرج إلا من `/users/:id/reveal` (غير منفذ) بصلاحية وسبب. |
| `phone` | موجود | `recipient`. **يُفضَّل عدم إرساله**؛ إن أُرسل لا يخرج منه إلا آخر رقمين. |
| `language` | موجود | `language` على المحادثة. |
| `lastActiveAt` | موجود | `lastInbound` (**بالثواني**؛ اضربه في ١٠٠٠). |
| `createdAt` / `requests` / `country` / `city` / `status` | ناقص | يلزم سجل. |
| `costUsd` / `rating` / `complaints` / `abuseFlags` / `preferences` / `version` | ناقص | |

### الشريك `PartnerRow`

المصدر الأقرب دليل `network/v1/…` مفتاح `partners`: ‏`Candidate[]` (حتى ٢٠٠، ونشط ٦ ساعات).

| الحقل | الحالة | المصدر |
|---|---|---|
| `id` * | مشتق | HMAC لـ`Candidate.id` (هو معرّف محادثة: لا يُرسل كما هو). |
| `name` / `city` | موجود | `Candidate.name` / `.city`. **الاسم لا يخرج إلا مع `kind: 'company'`**، وإلا حذفه الخادم. الدليل لا يذكر النوع، فكل الأسماء مخفية حتى يُرسل. |
| `services` | موجود | `[Candidate.service]`. |
| `available` | مشتق | `expires > الآن`. غيابه من الدليل لا يعني جهة غير مسجلة. |
| `status` / `kind` / `guest` / `coverage` / `branches` | ناقص | |
| `responseRate` / `acceptRate` / `completionRate` / `rating` / `complaints` / `createdAt` / `lastResponseAt` / `suspendReason` / `version` | ناقص | النسب من ١٠٠. |

الدليل **نشطون فقط**، وحسابات الشركاء (احتفاظ ٩٠ يومًا) بلا فهرس سرد. فعدد الشركاء من الدليل وحده = المتاحون الآن، لا كل المسجلين. لا يُعرض كذلك دون علم المالك.

**المدينة والمجال:** خيارات الفلتر في اللوحة قائمة عربية ثابتة (`src/portals/admin/src/lib/options.ts`). يرسل المصدر القيم نفسها، وإلا ظهرت في الجدول ولم يلتقطها الفلتر.

### تفاصيل الطلب `RequestExtras`

| القسم والحقل | المصدر |
|---|---|
| `contacts[]`: `partnerId` و`partnerName` و`partnerKind` | `collection.invites[].provider` (HMAC) و`.name`. الاسم لا يخرج إلا مع `partnerKind: 'company'`. |
| `contacts[].status` | `invites[].delivery`، أو `deliveries[].status`. `accepted` ≠ وصلت. |
| `contacts[].at` | `deliveries[].at`. **لا يُرسل** `deliveries[].id` (يحمل الرقم). |
| `offers[]` | `collection.offers[]`: ‏`name` إلى `partnerName` (مع `partnerKind: 'company'` فقط)، و`price`* و`currency`* و`kind` و`slot` و`withdrawn`، و`submittedAt` إلى `at`. **لا يُرسل** `contact` ولا `nonce` ولا `guestId`. |
| `approvals[]`: ‏`decision`* و`what` و`at` | لا سجل موافقات؛ يُترك. |
| `appointments[]`: ‏`stage` | `collection.appointment.stage`. **لا يُرسل** `ticket` ولا `code`. |
| `errors[]`: ‏`code`* | `lastFailure`. |

غير موجود في العقد الحقيقي: ما فهمه الذكاء، نتائج البحث، نص المفاوضات، السجل الزمني، تفصيل التكلفة. الشاشة تعرضها «غير متوفر من المصدر».

## ٥) ما يفعله خادم الإدارة

| البند | السلوك |
|---|---|
| الصلاحيات | `requests.view` / `users.view` / `partners.view` لكل مورد. |
| حقول إضافية | `costUsd` تحتاج `finance.view`. و`userId` تحتاج `users.view`. و`partnerId/Name` في التفاصيل تحتاج `partners.view`. تُحذف **قبل** البحث والفرز. |
| الفلاتر المشتقة | `hasOffers` و`abusive` و`complained`. |
| فلتر على حقل لا يوفره المصدر | 422 `not_provided`، لا قائمة فارغة. ومثله فترة على تاريخ ناقص. |
| `fields` في الرد | الحقول الموجودة فعلًا؛ اللوحة تعطّل ما عداها. |
| `counts` | أعداد الطلبات لكل حالة، من كل السجلات. |
| التنقيح | اسم الفرد لا يخرج، واسم الجهة للمنشأة فقط، والهاتف آخر رقمين. ومن النصوص: الروابط والبريد والرموز الطويلة وكل ٧ أرقام فأكثر. |

**حد التنقيح:** لا يتعرف على اسم شخص داخل جملة (ومنها الحاجة والملاحظات وتفضيلات المستخدم) ولا على رقم مكتوب بالحروف. لذلك لا يُرسل المصدر إلا صياغة وافق العميل على مشاركتها.

## ٦) غير منفذ

لا إجراءات على السجلات (حظر، اعتماد، إيقاف، إعادة محاولة) ولا كشف هوية. لا تقسيم صفحات عند المصدر: مناسب للآلاف لا لمئات الآلاف.

## ٧) قبول الربط

1. `cd src/portals/admin/server && npm test`.
2. مصدر تجريبي محلي ببيانات وهمية و`basis: 'demo'`، ثم مطابقة: حساب مالية لا يرى القوائم، وحساب دعم لا يرى الشركاء ولا أسماءهم في التفاصيل.
3. فحص رد `/list/*` و`/requests/:id` بحثًا عن أي رقم أو رمز أو رسالة.
4. لا `basis: 'actual'` قبل ذلك.
