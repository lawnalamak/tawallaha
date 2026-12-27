# طبقة خادم البوابة (TA-PARTNER-06)

`server/partner` معالج مستقل `Request → Response` يعتمد على Web Crypto فقط. **غير مركب**: لا يستدعيه الـWorker المشترك، ولا يتصل بأي مخزن أو بريد حقيقي.

```ts
const api = createPartnerApi({ store, mailer, origins, secret })
await api.handle(request) // مسارات /partner/v1/*
await api.sessionForVerifiedPhone(phone, request) // Set-Cookie أو null
```

## ما يعمل وما لا يعمل

| المسار                                           | الحالة                                   |
| ------------------------------------------------ | ---------------------------------------- |
| `auth/email/start`, `resend`, `verify`           | يعمل                                     |
| `auth/email/link`, `link/verify`                 | يعمل                                     |
| `session`, `session/end`                         | يعمل                                     |
| `workspace`, `dashboard` (قراءة)                 | يعمل                                     |
| `requests`, `requests/:id`                       | يعمل                                     |
| `commands`: `view`, `send_offer`, `revise_offer` | يعمل                                     |
| باقي الأوامر و`workspace/actions`                | 422 `not_available` دون أي تغيير         |
| `auth/email/register`, `invites/open`            | 404 `no_route`، والبوابة تعرض «غير متاح» |

التسجيل بالبريد متروك عمدًا: ينشئ شريكًا، ويجب أن يمر بسجل الشركاء الحقيقي لا بسجل مواز.

## قواعد الكتابة

بالترتيب، وكلها داخل معاملة واحدة:

1. `Origin` ضمن القائمة، وإلا 403.
2. جلسة صالحة وعضو موجود غير موقوف، وإلا 401 وتُحذف الجلسة. الدور يُقرأ من المخزن في كل طلب.
3. ترويسة `X-Partner-Identity` = `businessId:employeeId:role`. غيابها 400 `identity_required`، واختلافها 409 `account_changed`. القراءة تقبل غيابها وترفض اختلافها.
4. الصلاحية، ثم ملكية الطلب والفرع (404 واحد)، ثم إيصال `Idempotency-Key`، ثم الحالة والمهلة.

`session/end` لا يفحص الترويسة: الخروج يُنهي جلسة الكوكي أيًا كان صاحبها.

## ما يلزم الوكيل الرئيسي لتركيبها

1. **ترتيب التوجيه:** `/partner/v1/*` إلى `api.handle` قبل شرط `/partner/` في `server/wa/worker.ts`.
2. **مخزن:** تنفيذ `PartnerStore` في `server/partner/store.ts` (Durable Object أو D1). الشرط الأساسي: المعاملة تعمل وحدها، وتحفظ كل ما كتبته أو لا شيء. `memory-store.ts` للاختبار فقط. **لم أدرس** مطابقة بيانات الشركاء والطلبات الحالية في الـWorker لهذه الأنواع.
3. **بريد:** تنفيذ `Mailer.sendCode`؛ رفضه يسحب الرمز ويعيد 503.
4. **سر:** `secret` من أسرار الاستضافة لتجزئة الرموز. لم يُنشأ أي مفتاح.
5. **`origins`:** أصل البوابة المنشورة فقط.
6. **الجوال:** بعد تحقق واتساب الحالي يُستدعى `sessionForVerifiedPhone` من المتصفح نفسه، ويُرسل `Set-Cookie` مع التحويل إلى جذر البوابة. لا يوجد مسار HTTP يستدعيها. ينشئ جلسة لمالك النشاط فقط.
7. **بناء البوابة:** `VITE_PARTNER_API=""`.
8. **`package.json`:** أمر `test` لا يشمل `server/partner/*.test.ts`، فيلزم إضافته إليه أو إلى CI.

## قبل الإطلاق

- حد محاولات لكل عنوان IP (الموجود حد لكل بريد فقط).
- طلب رمز لبريد خلال دقيقة من طلب سابق يعيد معرّف الرمز نفسه لأي طالب (كما في المحاكي). لا يكشف الرمز، لكن من يعرف البريد يستطيع استنفاد محاولاته الخمس أو حد الإرسال. يُعالج مع حد IP أو بربط الرمز بمتصفح الطالب.
- حذف دوري للجلسات والرموز المنتهية والإيصالات القديمة. الإيصال يُحفظ مدة لا تقل عن صلاحية العرض.
- سياسة احتفاظ بسجل الإرسال.

## التشغيل

```
npx tsx --test server/partner/*.test.ts
npx playwright test -c e2e/partner/playwright.config.ts api.e2e.ts
```

بيانات الاختبار خيالية (`server/partner/testing.ts`)، والبريد يُحفظ في الذاكرة ولا يُرسل.
