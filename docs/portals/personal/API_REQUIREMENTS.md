# متطلبات الربط مع الخادم (للوكيل الرئيسي)

المرجع الملزم للأشكال: `shared/contracts/personal/index.ts` (`PROTOCOL_VERSION = 1`).
العميل: `src/portals/personal/data/http.ts`.
التنفيذ: `server/personal/` (انظر «حالة التنفيذ» في آخر الملف). **منشور على `tawallaha.com` دون أسرار** (رصد ٢٧ ديسمبر).

## عام
- نفس نطاق التطبيق، تحت `/api/personal`، وهو العنوان الافتراضي في بناء التطبيق.
- الجلسة: كوكي `HttpOnly; Secure; SameSite=Lax`. لا رمز في الجسم.
- كل طلب يحمل `x-tawallaha-client: personal`؛ ارفض ما يغيّر البيانات بدونها، ولا تفعّل CORS لنطاقات أخرى.
- `401` لا جلسة · `408/429/5xx` يعيد العميل المحاولة · بقية `4xx` رفض نهائي. مهلة العميل ٢٠ ثانية.
- كل رد يطابق العقد وإلا يرفضه العميل.

## المسارات
| المسار | المطلوب |
|---|---|
| `GET /snapshot` | `Snapshot` كاملة لصاحب الجلسة. `revision` يزيد مع كل تغيير. العميل يسأل كل ١٥ ثانية وهو ظاهر |
| `POST /commands` | `Command` ← `Snapshot` بعد التنفيذ. يحمل `x-tawallaha-account` (انظر أدناه) |
| `POST /attachments` | `multipart`: ‏`id`, `file` ← `{ url }`. يحمل `x-tawallaha-account` |
| `POST /auth/email/start` `{ email, lang }` | `EmailStart`: ‏`challengeId`, `expiresAt`, `resendAt` · `429` عند الإفراط |
| `POST /auth/email/verify` `{ challengeId, code }` | `200 { account }` + كوكي الجلسة · `400 { attemptsLeft }` رمز خاطئ · `410` منتهٍ · `429` بعد ٥ محاولات |
| `POST /link` `{ phone }` | `LinkStart`: ‏`linkId`, `code`, `waUrl`, `expiresAt` |
| `GET /link/:id` | `LinkStatus`؛ عند `verified` يضع كوكي الجلسة |
| `DELETE /session` | إنهاء جلسة هذا الجهاز. **يشترط** `x-tawallaha-account`: إن غاب أو خالف صاحب الجلسة `409` دون إنهاء ولا تغيير للكوكي. جلسة منتهية: `204` |
| `DELETE /account` | حذف الحساب وبياناته وملفاته. **يشترط** `x-tawallaha-account`: غياب أو اختلاف `409`، وجلسة منتهية `401`، دون أي تغيير |

## دخول البريد (دون جوال)
- رمز من ٦ أرقام، صالح ١٠ دقائق، لمرة واحدة، ٥ محاولات. إعادة الإرسال بعد ٦٠ ثانية وتلغي الرمز السابق.
- الرد واحد سواء وُجد الحساب أم لا. حد للطلبات لكل بريد ولكل عنوان IP. لا يُكتب الرمز في السجلات.
- `lang` إحدى `ar|en|ur|hi|bn` لنص الرسالة.
- حساب البريد يحمل `emailMasked` فقط. **لا يُربط بحساب رقم جوال تلقائيًا.**
- يحتاج مزود إرسال بريد مفعّلًا على الخادم (لم ننشئ مفتاحًا ولا خدمة).

## عزل الحسابات
- `x-tawallaha-account` = `account.id` الذي كُتبت له الرسالة. إن غاب أو لم يطابق صاحب الجلسة: **`409` دون تنفيذ**.
- الخروج العادي والحذف يرسلان الحساب **المعروض على الشاشة** لحظة فتح التأكيد، لا حساب الجلسة الحالي. على المتصفح أن يرتّب طلبات تغيير الجلسة بين الألسنة (Web Locks) حتى لا يمسح رد متأخر كوكي حساب أحدث.
- `GET /snapshot` يعيد `account.id` ثابتًا للحساب نفسه بعد كل دخول.
- الضيف محلي على الجهاز في الإصدار ١: لا مسار `/auth/guest`، ولا يُرسل شيء للخادم قبل الدخول، ورسائله لا تُرسل للحساب إلا بتأكيد المستخدم.

## قواعد يفرضها الخادم (لا يعتمد على الواجهة)
1. **عدم التكرار:** `command.id` (وهو `message.id`) يُنفَّذ مرة واحدة لكل حساب.
2. **الملكية:** كل `requestId` و`offerId` وغيرها يُتحقق أنها لصاحب الجلسة.
3. **الموافقات:** لا تواصل ولا حجز ولا مشاركة بيانات قبل `approval.decide` بـ`approve: true`، ولا تشارك إلا ما في `shares`. تسقط الموافقة عند تغيّر الطلب أو العرض أو انتهاء `expiresAt`.
   - يرسل التطبيق مع `offer.action` الحقل `seen` (ناتج `offerVersion` للعرض كما ظهر)، وتحمل موافقة الحجز `offerVersion`.
     إن اختلف عن العرض الحالي أو لم يعد `active` أو انتهى `validUntil` يرد الخادم `400 {"error":"changed"}` ولا ينفذ شيئًا.
     ما يولد العروض مستقبلًا عليه أن يملأ `offerVersion`، وموافقة على عرض دونه لا تُقبل.
4. **العروض:** لا يُقبل منتهٍ أو مسحوب. `provider` في `origin` للمؤكد من المزود فقط.
5. **الأحداث:** لا تُرسل `events` إلا لما حدث فعلًا؛ بلا تفكير داخلي للنموذج.
6. **المرفقات:** حد ١٥ ميجابايت و١٠ لكل رسالة، فحص النوع الحقيقي، رابط خاص مؤقت، وتقديم الملفات دون تنفيذ (`nosniff` و`Content-Disposition`) و**`cache-control: no-store`**.
7. **التحقق من الرقم:** الرمز قصير العمر (١٠ دقائق)، لمرة واحدة، مربوط بالرقم المدخل وبالجهاز الذي طلبه، مع حد للمحاولات. يُقبل من رسالة واردة من **نفس الرقم** فقط. ملاحظة أمنية: قد يخدع طرف ثالث مستخدمًا ليرسل رمزًا طلبه هو؛ لذلك يجب أن يذكر رد واتساب بوضوح أن إرساله يربط جهازًا جديدًا ويطلب تأكيدًا.
8. **التنبيهات:** `dedupeKey` ثابت لكل حدث، وقناة واحدة حسب `notifyChannel`، مع احترام `mutedTypes`. الخادم يولّد `appointment_soon` و`offer_expiring`.
9. **الذاكرة:** ترفض `memory.upsert` إن كانت `memoryEnabled = false`، ولا تُستنتج معلومات حساسة.
10. **تغيير الموعد:** `appointment.reschedule` طلب حتى يؤكده المزود.
11. **البلاغات:** `message.report` ‏(`messageId`, `reason`: ‏`offensive|unsafe|wrong|other`) يُحفظ مع نص الرد ويصل لمن يراجعه (شرط Google Play لمحتوى الذكاء الاصطناعي).
12. **الحذف:** `DELETE /account` يحذف الحساب وبياناته وملفاته فعلًا. ما يلزم الاحتفاظ به نظامًا يُذكر في سياسة الخصوصية.

## ربط القنوات
- حساب واحد لكل رقم؛ رسائل واتساب وطلباته تظهر في `Snapshot` بـ`channel: 'whatsapp'`.
- زر «افتح في واتساب» يرسل نصًا يبدأ برقم الطلب `ref`؛ على الخادم ربطه بالطلب.
- محرك الذكاء هو من يكتشف اللغة واللهجة ويقرر إن كانت الرسالة طلبًا جديدًا أو تابعة (`requestId` تلميح).

## حالة التنفيذ
- **منفّذ ومختبر محليًا:** كل المسارات أعلاه، و`GET /api/personal/health`، و`POST /internal/whatsapp/verify`.
- **غير منفّذ:** جسر المزودين (`PROVIDER_SECRET`)؛ لذلك لا تظهر عروض، ولا تُختلق.
- **Web Push:** غير منفّذ؛ التذكير يظهر داخل محادثة التطبيق فقط.

## رقعة واتساب (`wa-link.patch`)
يطبقها مالك واتساب، وتحتاج في خدمته `PERSONAL_LINK_URL` (عنوان `/api/personal/internal/whatsapp/verify`) و`WA_LINK_SECRET`.
- أي رسالة فيها رمز ربط لا تدخل المحادثة ولا النموذج ولا السجلات، ولو كان الضبط ناقصًا أو خادم التطبيق معطلًا.
- إن لم يتأكد الرد (مهلة ٥ ثوان، خطأ، تحويل، JSON تالف) يصل المرسل تنبيه بلا رمز ولا ادعاء نجاح، وبقية الدفعة تكمل.
  السجل علامة ثابتة فقط: `wa_personal_link_unconfirmed` أو `wa_personal_link_reply_failed`.
- الخادم يجيب إعادة تسليم الرسالة نفسها بـ`{"handled":true,"duplicate":true}` فلا يرد عليها مرتين.
  منع تكرار **التنبيه** عند تعطل الخادم محلي في النسخة العاملة، وليس مضمونًا بعد إعادة تشغيلها.

## النشر

كله من المتصفح، بلا أوامر على جهاز أحد. ينشره المالك بـCloudflare Workers Builds، وهو مستقل عن GitHub Actions.
**ربط المستودع ينشر فورًا**، فلا يُفعل قبل قرار النشر.

1. **الكود:** دمج `feature/personal-app` في `release/personal-web` (انظر `HANDOVER.md`).
2. **لوحة Cloudflare** (الحساب الذي فيه نطاق `tawallaha.com`): ‏Workers & Pages ← Create ← Import a repository،
   ثم اختيار `lawnalamak/tawallaha`. منح تطبيق Cloudflare على GitHub الوصول صلاحية جديدة يقررها المالك؛ يكفي
   هذا المستودع وحده.
3. **إعداد البناء:**

   | الحقل | القيمة |
   |---|---|
   | اسم الـWorker | `tawallaha-personal` (مطابق لـ`wrangler.personal.jsonc`) |
   | Production branch | `release/personal-web` |
   | Build command | `npm ci && VITE_PERSONAL_API=/api/personal npx vite build -c src/portals/personal/vite.config.ts --outDir ../../../dist/personal-site/app --emptyOutDir` |
   | Deploy command | `npx wrangler deploy -c wrangler.personal.jsonc` |
   | متغير بناء | `NODE_VERSION` = `24` |
   | بناء الفروع الأخرى | معطّل |

   أمر البناء يُكتب هنا لأن Workers Builds لا يأخذ `build.command` من ملف الإعداد
   (https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). الخطة المجانية تعطي ٣٠٠٠ دقيقة بناء
   شهريًا (https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/).
4. **الأسرار:** من Settings ← Variables and Secrets للـWorker، كلها بنوع **Secret** حتى لا يمسحها النشر التالي.
   لا تُكتب في المستودع ولا المحادثة:

   | السر | الغرض |
   |---|---|
   | `RESEND_API_KEY` | مفتاح إرسال فقط من حساب Resend الذي يملك `tawallaha.com` |
   | `OPENAI_API_KEY` | ردود المساعد |
   | `REVIEW_EMAIL`، `REVIEW_CODE` | حساب مراجعي Google Play |
   | `PLAY_CERT_SHA256` | بصمة توقيع Play لملف `assetlinks.json` |
   | `WA_LINK_SECRET`، `WA_NUMBER` | بعد تطبيق `wa-link.patch` لدى مالك واتساب |

5. **التحقق من المتصفح:**
   - `https://tawallaha.com/api/personal/health` يبيّن ما تفعّل (`email`، `ai`، `whatsapp`).
   - `https://tawallaha.com/app/` و`/app/privacy.html` يفتحان.
   - بعد ضبط البصمة: `https://tawallaha.com/.well-known/assetlinks.json` (قبلها 404)، ويؤكده
     `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://tawallaha.com&relation=delegate_permission/common.handle_all_urls`.

الخدمة `tawallaha-personal` تأخذ أربعة مسارات فقط ولا تغيّر `tawallaha-web` ولا خدمات واتساب.
`providers` تبقى `false` حتى يُنفَّذ جسر المزودين، ولو ضُبط `PROVIDER_SECRET`.
