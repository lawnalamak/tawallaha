# عقد الدخول والتسجيل بالبريد برمز مؤقت (TA-PARTNER-02 و09)

المخططات في `shared/contracts/partner/auth.ts`. المحاكي `data/simulator/auth.ts` و`gateway.ts` مرجع تنفيذي للقواعد.
منفذ في `server/partner`، وغير مركب بعد (`SERVER.md`). `register` يعتمد على سجل الشركاء الأصلي (`registry.ts`، منفذ عند `fc8513c` وغير منشور): دونه يرد 503.

## المبدأ

الرمز يثبت ملكية البريد فقط. لا ينشئ شريكًا، ولا يعتمده، ولا يربط حسابين.
اعتماد الشريك يبقى في `business.verification` ولا يتغير بالدخول.

## المسارات (POST، JSON)

| المسار                               | الطلب                                                                          | الرد                                                |
| ------------------------------------ | ------------------------------------------------------------------------------ | --------------------------------------------------- |
| `/partner/v1/auth/email/start`       | `{email}`                                                                      | `{challengeId, expiresAt, resendAt}`                |
| `/partner/v1/auth/email/resend`      | `{challengeId}`                                                                | مثله                                                |
| `/partner/v1/auth/email/verify`      | `{challengeId, code}`                                                          | `{outcome:"signed_in"}` أو `{outcome:"no_partner"}` |
| `/partner/v1/auth/email/register`    | `{type, name, city, service, consent: true, challengeId}` مع `Idempotency-Key` | `session`                                           |
| `/partner/v1/auth/email/link`        | `{email}` (بجلسة)                                                              | `{challengeId, expiresAt, resendAt}`                |
| `/partner/v1/auth/email/link/verify` | `{challengeId, code}` (بجلسة)                                                  | 204                                                 |

و`GET /partner/v1/workspace` يضيف `loginEmail` (بريد الدخول المربوط للمستخدم نفسه أو `null`).

## الأخطاء `{ "error": "..." }`

| الحالة | الرمز                                            | المعنى                         |
| ------ | ------------------------------------------------ | ------------------------------ |
| 422    | `wrong_code`                                     | رمز خاطئ                       |
| 410    | `code_expired`                                   | انتهى الرمز، أو طلبه متصفح آخر |
| 429    | `too_many_attempts`, `resend_wait`, `send_limit` | حدود                           |
| 429    | `rate_limited`                                   | حد المصدر في الساعة            |
| 401    | `identity_expired`                               | انتهى إثبات البريد قبل التسجيل |
| 403    | `member_disabled`                                | العضو موقوف                    |
| 409    | `already_registered`, `email_taken`              | منع التكرار                    |
| 400    | `key_required`                                   | `register` دون مفتاح           |
| 422    | `invalid`, `short_field`                         | حقول التسجيل أو الموافقة       |
| 503    | `unavailable`                                    | البريد أو السجل غير متاح       |

على هذه المسارات وعلى `session`: أي 404 أو 405 أو 5xx أو رد غير مطابق للعقد تعرضه البوابة «الخدمة غير متوفرة» ولا تفتح جلسة.
وبعد `signed_in` لا تدخل البوابة إلا إذا أعاد `GET session` جلسة.

## ما يجب على الخادم فرضه

- رمز من ٦ أرقام من مولد آمن، صالح ١٠ دقائق، مرة واحدة، ويُخزن مجزأ (hash) لا نصًا.
- الرمز للمتصفح الذي طلبه: كوكي `tw_partner_flow` (`HttpOnly; Secure; SameSite=Lax`). متصفح آخر لا يجربه ولا يعيد إرساله، ويأخذ رمزًا خاصًا به.
- طلبان متزامنان من المتصفح نفسه رسالة واحدة ونتيجة واحدة؛ فشلها 503 للاثنين دون رمز باقٍ.
- ٥ محاولات خاطئة تبطل الرمز. إعادة الإرسال بعد ٦٠ ثانية وتبطل السابق. ٥ رسائل في الساعة لكل بريد.
- لكل مصدر موثوق ٢٠ رسالة و٦٠ محاولة في الساعة، دون حفظ العنوان (`SERVER.md`). ينفذه الخادم لا المحاكي.
- `resendAt` = وقت الإرسال + ٦٠ ثانية بالضبط؛ البوابة تحسب منه المدد حتى لا تؤثر ساعة الجهاز.
- `start` يرد بالشكل نفسه سواء كان البريد معروفًا أم لا. لا يُعاد الرمز في أي رد.
- رمز الربط لا يصلح للدخول ولا العكس، ولا يُستعمل أو يعاد إرساله إلا من الجلسة التي طلبته.
- عند `verify` لبريد غير مربوط يُسأل سجل الشركاء. تعطله 503 والرمز يبقى صالحًا. شريك يعرفه السجل يدخل، ويُنشأ سجل بوابته إن لم يوجد.
- إثبات البريد بلا شريك: يُحفظ ١٥ دقيقة ويشير إليه الكوكي نفسه بقيمة جديدة. `register` يأخذ البريد منه فقط، لا من الطلب، مع `challengeId` للرمز نفسه.
- `register` ينشئ الشريك في السجل أولًا. لا جلسة دون رد صحيح منه. إعادة الطلب نفسه بالمفتاح نفسه ترد الحساب نفسه؛ محتوى أو مفتاح آخر بعد النجاح 409.
- `link/verify` يرد `email_taken` إذا كان البريد لشريك آخر في السجل.
- جلسة جديدة (تدوير المعرف) عند كل دخول، وفحص `Origin` على كل POST.
- **منع التكرار:** بريد دخول **مثبت** واحد لعضوية واحدة. البريد المكتوب دون تحقق (للتواصل أو في حساب واتساب) لا يحجز شيئًا ولا يمنع التسجيل ولا يُربط به.
- **المسار الحالي بالجوال** (`/partners/access`): يبقى كما هو حين يكون الدخول بالجوال مغلقًا، ويبقى للتسجيل بالجوال في الحالين.

## الدخول بالجوال (TA-PARTNER-14 و15)

**مغلق** ما لم يمرّر المضيف `phone: { proofs, home }`. العقد مع واتساب في `shared/contracts/partner/phone.ts` (TA-18).

| النداء                                                | الإرسال                                                               | الرد                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /partner/v1/phone/availability`                  |                                                                       | `{enabled}`                                                                       |
| `POST /partner/v1/phone/start`                        | `{phone}`                                                             | `{link, expiresAt}` وكوكي `tw_partner_flow` لثلاثين دقيقة. `link` على `wa.me` فقط |
| `GET /partner/v1/phone/return?proof=…`                | كوكي المتصفح                                                          | `303` إلى البوابة مع كوكي الجلسة، أو إلى `#/login?phone=<سبب>` دونها              |
| `POST https://portal.internal/verified-phone` (داخلي) | `{phone, account?, proof:{id, state, expiresAt}}` مع `Cookie` المتصفح | `{cookie}`                                                                        |

الأسباب: `other_browser`، `proof_expired`، `proof_used`، `no_partner`، `invalid`، `member_disabled`، `unavailable`. الإثبات يفتح **جلسة واحدة** في المتصفح الذي بدأ؛ الرفض لمتصفح آخر لا يستهلكه. `state` يُحسب من كوكي المتصفح لا من الرابط، ودون كوكي (معاينة رابط) لا يُنادى واتساب.

- الشريك المسجل بالبريد بلا رقم: `contacts.whatsapp` و`employee.phone` فارغان، ولا تصله طلبات بعد. رقم واتساب لا يتغير بتعديل الملف بل بتحقق مستقل.

## رمز واتساب (TA-PARTNER-18)

**مغلق** ما لم يمرّر المضيف `proofs.code`. العقد مع واتساب في `SERVER.md`.

| النداء                               | الإرسال                                | الرد                                                                      |
| ------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------- |
| `GET /partner/v1/phone/availability` |                                        | `{enabled, code: true}`                                                   |
| `POST /partner/v1/phone/code`        | `{phone, consent: true, challengeId?}` | `{challengeId, expiresIn, resendIn, from}` (ثوان) وكوكي `tw_partner_flow` |
| `POST /partner/v1/phone/code/verify` | `{challengeId, code, register?}`       | `{existing, account}` وكوكي الجلسة                                        |

`account` = `{businessId, employeeId}` لصاحب الكوكي، ولا ترحيب لغيره. `from` لا يُقبل إلا `966530999475`.

`register` = `{type, name, city, service, consent: true}`. الأخطاء: `phone`، `consent_required`، `code_disabled`، `no_whatsapp`، `send_unconfirmed`، `send_limit`، `resend_wait`، `rate_limited`، `other_browser`، `code_expired`، `code_format`، `wrong_code`، `too_many_attempts`، `short_field`، `invalid`، `no_partner`، `member_disabled`، `unavailable`.

## غير موجود بعد

- تركيب الخادم وإرسال البريد الحقيقي (لم تُرسل أي رسالة)، ودمج ونشر طرف سجل الشركاء لعقد `find`/`register` (منفذ عند `920d892`).
- إضافة رقم واتساب لشريك سجل بالبريد، وإلغاء ربط البريد، واستعادة الوصول لمن فقد البريد والرقم.
