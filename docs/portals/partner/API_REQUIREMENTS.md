# متطلبات الربط الخلفي

العقود الكاملة في `shared/contracts/partner` (zod). عميل البوابة: `src/portals/partner/data/http.ts`.

## تنبيه توجيه مهم
`server/wa/worker.ts` يلتقط كل ما يبدأ بـ `/partner/` ويعيد 404 إن لم يكن رابطًا مؤقتًا، لذلك **يجب توجيه `/partner/v1/*` قبل ذلك الشرط**.

## المسارات
| الطريقة | المسار | الطلب | الرد |
| --- | --- | --- | --- |
| GET | `/partner/v1/session` | — | `session` أو `null` أو 401 |
| POST | `/partner/v1/session/end` | `{}` | 204 |
| GET | `/partner/v1/workspace` | — | `workspace` |
| POST | `/partner/v1/workspace/actions` | `workspaceAction` | `workspace` |
| GET | `/partner/v1/dashboard` | — | `dashboard` |
| GET | `/partner/v1/requests` | `listQuery` | `listResult` |
| GET | `/partner/v1/requests/:id` | — | `partnerRequest` |
| POST | `/partner/v1/requests/:id/commands` | `requestCommand` | `partnerRequest` |

الأخطاء: `{ "error": "رمز" }` مع 400/422 (بيانات)، 401، 403، 404، 409 (تعارض)، 410 (انتهى).

## ما يجب على الخادم فرضه
المحاكي (`data/simulator`) مرجع تنفيذي لهذه القواعد.
- **الهوية من الجلسة فقط**: كوكي `HttpOnly; Secure; SameSite`، مع حماية CSRF بفحص `Origin`. لا يُقبل `businessId` من العميل.
- **العزل**: طلب شريك آخر يعيد 404 مثل غير الموجود. والموظف المقيد بفرع لا يرى غيره.
- **الصلاحيات** حسب `domain/permissions.ts`، و**الحالات** حسب `ALLOWED` في `domain/machine.ts`.
- **`Idempotency-Key`** على كل كتابة: تكرار المفتاح نفسه لا يكرر الأثر، واستعماله لمحتوى مختلف يعيد 409.
- **الانتهاء**: مهلة الرد وصلاحية العرض تُطبق في الخادم.
- **حجب البيانات**: أرقام الموظفين لغير المالك، و`minPrice` لمن لا يملك `catalog.write`، ولا يصل `minPrice` لأي عميل.
- **المرفقات**: رفع برابط قصير الأجل (٥ م.ب، JPEG/PNG/WebP/PDF) مع فحص النوع. يلزم مسار رفع لم يُعرّف في العقد بعد.

## الدخول والتسجيل
- الدخول بالبريد برمز مؤقت: العقد الكامل في `AUTH_CONTRACT.md`.
- النموذج الحي يرسل إلى `/partners/access` الحالي. يقبل فقط `Origin` من `tawallaha.com` أو عنوان workers، فلن يعمل من رابط معاينة آخر.
- بعد التحقق يرسل الخادم رابط `/partner/…` القديم. المطلوب: أن ينشئ جلسة للبوابة ويحوّل إليها.
- مسار الجوال الحالي يتجاهل «نوع الحساب»، ولا يتحقق من ملكية البريد.
- حدود التجربة الحالية (٦ ساعات، ٥ دعوات، هوية غير موثقة) تحتاج قرارًا قبل الإطلاق.
- **لا تغيّروا** مسار `/bid/…` المؤقت للمزود غير المسجل.

## محرك الذكاء (مع الوكيل المختص)
`request_suggestion` يعيد `suggestion` بمصدر `engine`، ويطبق `assistantSettings` وقواعد التحويل للإنسان. لا يُنشأ محرك ثانٍ.

## تعديلات على ملفات مشتركة (للوكيل الرئيسي)
1. `package.json`: أوامر `partner:build` و`partner:test` و`partner:e2e`.
2. الاستضافة: تقديم `dist/partner-portal` تحت مسار مثل `/partners/app/`.
3. CI: تشغيل الأوامر الثلاثة.
4. رابط «بوابة الشركاء» من الموقع بعد الربط الحقيقي.
