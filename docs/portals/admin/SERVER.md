# طبقة خادم الإدارة (`src/portals/admin/server`)

طبقة HTTP مستقلة لـ`/api/admin`: الدخول بعاملين، الجلسات، دعوة الموظفين وصلاحياتهم. **غير موصولة بالإنتاج ولا منشورة**، ولا تفتح قاعدة بيانات أو اتصالًا أو مخزن أسرار من نفسها. لا تقرأ محادثات ولا تفهرسها.

دالة قياسية `(Request) => Promise<Response>` دون حزم خارجية (Node built-ins فقط).

## الربط
```ts
const handle = createAdminHandler({
  store,        // AdminStore: ‏transaction واحدة متسلسلة، كلها أو لا شيء
  verifier,     // VerificationProvider، أو createNodeVerifier({ sealingKey })  (32 بايت من المضيف)
  invites,      // InviteDelivery: ‏send({ email, name, link, expiresAt })
  origin: 'https://admin.example.com',
  clientIp: (request) => request.headers.get('cf-connecting-ip') ?? '',
  basis: 'demo', // 'actual' لبيانات حقيقية فقط
  sources: {},   // مصادر الرئيسية، انظر أدناه. ما لا يربط يظهر «غير مربوط»
})
// أول مالك: من المضيف فقط، لا عبر HTTP
await createOwnerInvite({ store, invites, origin }, { name, email })
```
- `createMemoryStore()` للاختبار والتجربة المحلية فقط: يضيع كل شيء بإعادة التشغيل.
- أي مخزن حقيقي يمر أولًا على `test/store-contract.ts`. عليه ضمان التسلسل (منع إعادة الرمز وحد المحاولات يعتمدان عليه) وأن يكون سجل `audit` للإضافة فقط. `createDurableStore` يمر على العقد داخل محاكي Workers على تخزين SQLite (`node ops/admin/verify-store.mjs`).

## المدخل الواحد على `https://tawallaha.com/admin/`
**لم يُنشر شيء من هذا العمل.** المدخل في الفرع هو `server/host.ts`، ولا مدخل غيره:

- العامل (`wrangler.admin.jsonc`): يقدم ملفات `dist/admin-site` تحت `/admin/`، ويمرر `/api/admin/*` إلى كائن دائم واحد `AdminIdentity` بمخزنه `durable-store.ts`. يقبل أصل `https://tawallaha.com` وحده.
- بوابة الموقع (`ops/admin/web-gateway.ts`): توجه المسارات الثلاثة إلى العامل برابط خدمة، وتمرر ترويسات محددة فقط. **كل ترويسة يقرؤها الخادم يجب أن تكون في قائمتها**، ومنها `x-admin-activity`: دونها تنتهي كل جلسة بعد 30 دقيقة من الدخول (أصلح في TA-ADMIN-11 ويغطيه `verify-browser.mjs`).
- من أسرار المضيف: `ADMIN_SEAL_KEY` ‏(64 خانة ست عشرية؛ دونه يرد الخادم `503`)، و`ADMIN_OWNER_SETUP` ‏(`{email, digest, expiresAt}` لدعوة المالك الأول مرة واحدة، صلاحيتها 72 ساعة على الأكثر؛ `digest` هو SHA-256 للرمز بصيغة base64url، والرمز لا يصل الخادم إلا عند التفعيل).
- رابط التفعيل `https://tawallaha.com/admin/#/invite/<token>`. لا مزود بريد مربوط، فدعوة الموظفين غير متاحة في البناء الفعلي.
- مصدر القراءة (اختياري، TA-ADMIN-12): `ADMIN_SOURCE` ربط خدمة خاص إلى مدخل مسمى، و`ADMIN_SOURCE_SERVES` ما يجيبه. `server/binding.ts` يرسل `GET` مجردًا، ويقبل `200` بـ JSON لا يزيد على 5 ميغابايت خلال 5 ثوانٍ، ثم تفحص `records.ts` كل سجل. دونهما يعمل الدخول وكل مورد «غير مربوط». العقد في `READ_BINDING.md`.
- منبه كل ساعة يحذف المنتهي من الجلسات والدعوات والتحديات والتفعيلات وعدادات المحاولات.
- **خطة Workers:** تجزئة كلمة المرور استغرقت نحو 250ms في محاكي محلي، فوق حد المجانية 10ms. تقاس على الحساب الفعلي.

البناء وأوامر التحقق في `ops/admin/README.md`.

## المسارات
| المسار | الحالة |
|---|---|
| `/auth/login` `verify` `logout`، `/auth/invite/accept` `confirm` `cancel` | منفذة |
| `/session`، `/roles`، `/list/staff` `sessions` `logins` `audit` | منفذة |
| `/actions`: ‏`staff.add` `reinvite` `setRole` `disable`، `session.revoke`، `role.setPermission` | منفذة |
| `GET /snapshot` | منفذ (أعداد مجمعة، TA-ADMIN-08)، طرف الربط جاهز وينقصه مصدر حقيقي |
| `POST /list/requests` `users` `partners`، `GET /requests/:id` | منفذة (قراءة فقط، TA-ADMIN-09): `503 not_connected` بلا مصدر. انظر `READ_BINDING.md` |
| `GET /index` | منفذ (TA-ADMIN-26 و27): للمالك اسم الفهرس المنفصل، أو «تعذّر التحقق» إن لم يقل القارئ؛ لغيره `{}`. انظر `SOURCE_BINDING.md` |
| `/alerts` `/system`، باقي `/list/*`، `/users/:id/reveal`، `/ai/playground`، باقي الإجراءات | جلسة ثم صلاحية ثم `404 not_found` |

## القوائم وتفاصيل الطلب
الصلاحية لكل مورد ثم المصدر. الرد: `rows` `total` `page` `pageSize` `asOf` `since` `fields`، و`counts` للطلبات. الطلبات والأفراد تُقرأ صفحة من المصدر: `cursor` في السؤال، و`cursors` و`sortable` في الرد، و`total` قد يُترك. أخطاؤه: `503 not_connected` بلا مصدر، `503 unavailable` لمصدر متعثر أو معيب، `422 not_provided` لفلتر على حقل لا يوفره المصدر، `403` لفلتر على حقل لا يراه الدور. `/session` يعيد `unavailable` بالشاشات غير المتاحة كي تغلقها اللوحة. العقد كاملًا في `READ_BINDING.md`.

## `GET /snapshot` ومصادر الرئيسية
يتطلب `dashboard.view`. **الرد أرقام وتواريخ ورموز معروفة فقط**: لا صفوف ولا معرّفات ولا مدن ولا نص حر. الحساب كله على الخادم بتعريفات `shared/contracts/admin/overview.ts`، وهي نفسها في العرض التجريبي.

```
GET /api/admin/snapshot?preset=today|yesterday|week|month
GET /api/admin/snapshot?preset=custom&from=2026-12-01&to=2026-12-27
```
الأيام بتوقيت الرياض (`utcOffsetMinutes` يغيره)، و`from` و`to` يومان كاملان شاملان، وأقصى مدى 366 يومًا. غير ذلك `400 invalid` دون قراءة أي مصدر.

المضيف يمرر دالة لكل مصدر يملكه، وكلها اختيارية:
```ts
sources: {
  requests, users,                               // مصدر يُقرأ صفحة: page وfigures (READ_BINDING.md، ١-ج)، أو دالة تعيد الكل
  partners, aiCalls, costs,                      // async () => ({ rows, asOf, since })
  requestDetail: async (id) => ({ ... }),        // لشاشة الطلب فقط
},
sourceTimeoutMs: 5000,
```
- `asOf`: وقت صحة البيانات. `since`: السجلات مكتملة ابتداءً منه (`0` = كلها). الطلبات المفتوحة تعاد مهما قدمت.
- المصدر لا يستلم المستخدم ولا الصلاحيات. `costs` لا يقرأ إلا لمن يملك `finance.view`.

| في الرد | المحتوى |
|---|---|
| `period` `previous` | حدود الفترة وسابقتها كما عُدّت |
| `figures.<اسم>` | `{state:'ok', value, previous}` أو `{state:<سبب>}` |
| `daily` `statusMix` | أعداد لكل يوم ولكل حالة |
| `down` | المصادر غير المربوطة أو المتعثرة |
| `links` | لكل وجهة: `open` أو `forbidden` أو `not_built` |
| `asOf` | أقدم مصدر مقروء |

أسباب غياب الرقم: `forbidden` · `not_connected` · `failed` (خطأ أو مهلة أو رد معيب) · `uncovered` (`since` بعد بداية الفترة) · `not_provided` (سجلات بلا الحقل الذي يُحسب منه) · `empty`. لا يعرض أيها صفرًا.

كل حقل يدخل في رقم يفحص نوعه؛ نص مكان رقم أو حالة غير معروفة يجعل المصدر `failed`. تفاصيل الخطأ تذهب إلى `onError` ولا تصل المتصفح. مع `basis: 'actual'` يرفض مصدر تكلفة فيه صفوف `demo`.

`links` يقررها الخادم: `forbidden` إن لم يملك الدور إذن القائمة، ثم `not_connected` لقائمة بلا مصدر، ثم `not_built`. المالية والذكاء `not_built` لأن شاشتيهما تحتاجان صفوفًا لا يرسلها الخادم.

## قواعد مطبقة
- الكوكي `__Host-admin_session` (`HttpOnly; Secure; SameSite=Strict`)، جديدة بعد العامل الثاني، ويخزن ملخصها فقط.
- 8 ساعات مطلقة و30 دقيقة خمول. **لا يجدد الخمول إلا طلب يحمل `x-admin-activity: user`**، وترسله اللوحة حين يكون الموظف قد استعملها (نقر أو مفتاح أو لمس أو عجلة) بعد آخر طلب نجح. الاستطلاع الآلي لا يحمله.
- كل طلب: ترويسة `x-admin-request: 1`، وفي `POST` مطابقة `Origin`.
- 5 إخفاقات (كلمة مرور ورمز معًا) تقفل البريد 15 دقيقة، و30 لكل IP في 15 دقيقة. تحتسب المحاولة قبل فحصها فلا تمر محاولات متوازية. كلمة المرور الصحيحة وحدها لا تصفر العداد.
- خطوة TOTP المقبولة لا تقبل ثانية، ولا ما قبلها، ومنها رمز التفعيل.
- الصلاحيات تحسب من الدور الحالي في كل طلب. تغيير الدور أو التعطيل يبطل الجلسات.
- scrypt ‏(N=2^15, r=8, p=3)، ومفاتيح TOTP مشفرة AES-256-GCM.
- الدعوة ترسل **بعد** حفظها؛ فشل الإرسال يلغي الحساب الجديد والرابط ولا يسجل المفتاح كمنفذ.

## التشغيل
```
cd src/portals/admin/server
npm test            # 75 اختبارًا ببيانات example.test
npm run typecheck   # بعد npm ci في src/portals/admin
```

### خادم محلي للتجربة
`server/test/local-server.ts` يقدم بناء اللوحة على `127.0.0.1:4175/admin/` (الملفات تمر عبر `host.ts` بترويساته) و`/api/admin` بمخزن في الذاكرة ومصادر وهمية، وعلى `4176` مخزنًا فارغًا لتجربة تفعيل المالك. للاختبار فقط: حساباته وكلمة مروره ومفتاحه مكتوبة في الملف.
```
cd src/portals/admin
npx vite build --outDir dist-local && node --import tsx server/test/local-server.ts
```
