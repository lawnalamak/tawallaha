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
- أي مخزن حقيقي يمر أولًا على `test/store-contract.ts`. عليه ضمان التسلسل (منع إعادة الرمز وحد المحاولات يعتمدان عليه) وأن يكون سجل `audit` للإضافة فقط.

## المسارات
| المسار | الحالة |
|---|---|
| `/auth/login` `verify` `logout`، `/auth/invite/accept` `confirm` `cancel` | منفذة |
| `/session`، `/roles`، `/list/staff` `sessions` `logins` `audit` | منفذة |
| `/actions`: ‏`staff.add` `reinvite` `setRole` `disable`، `session.revoke`، `role.setPermission` | منفذة |
| `GET /snapshot` | منفذ (أعداد مجمعة، TA-ADMIN-08)، ينقصه مصدر حقيقي |
| `POST /list/requests` `users` `partners`، `GET /requests/:id` | منفذة (قراءة فقط، TA-ADMIN-09): `503 not_connected` بلا مصدر. انظر `READ_BINDING.md` |
| `/alerts` `/system`، باقي `/list/*`، `/users/:id/reveal`، `/ai/playground`، باقي الإجراءات | جلسة ثم صلاحية ثم `404 not_found` |

## القوائم وتفاصيل الطلب
الصلاحية لكل مورد ثم المصدر. الرد: `rows` `total` `page` `pageSize` `asOf` `since` `fields`، و`counts` للطلبات. أخطاؤه: `503 not_connected` بلا مصدر، `503 unavailable` لمصدر متعثر أو معيب، `422 not_provided` لفلتر على حقل لا يوفره المصدر، `403` لفلتر على حقل لا يراه الدور. `/session` يعيد `unavailable` بالشاشات غير المتاحة كي تغلقها اللوحة. العقد كاملًا في `READ_BINDING.md`.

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
  requests: async () => ({ rows, asOf, since }), // RequestRow[]
  users, partners, aiCalls, costs,               // الشكل نفسه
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
- 8 ساعات مطلقة و30 دقيقة خمول. **لا تجدد الخمول:** `/session` `/snapshot` `/alerts` `/system` `/requests/:id` `/list/requests` لأن اللوحة تطلبها تلقائيًا.
- كل طلب: ترويسة `x-admin-request: 1`، وفي `POST` مطابقة `Origin`.
- 5 إخفاقات (كلمة مرور ورمز معًا) تقفل البريد 15 دقيقة، و30 لكل IP في 15 دقيقة. تحتسب المحاولة قبل فحصها فلا تمر محاولات متوازية. كلمة المرور الصحيحة وحدها لا تصفر العداد.
- خطوة TOTP المقبولة لا تقبل ثانية، ولا ما قبلها، ومنها رمز التفعيل.
- الصلاحيات تحسب من الدور الحالي في كل طلب. تغيير الدور أو التعطيل يبطل الجلسات.
- scrypt ‏(N=2^15, r=8, p=3)، ومفاتيح TOTP مشفرة AES-256-GCM.
- الدعوة ترسل **بعد** حفظها؛ فشل الإرسال يلغي الحساب الجديد والرابط ولا يسجل المفتاح كمنفذ.

## التشغيل
```
cd src/portals/admin/server
npm test            # 60 اختبارًا ببيانات example.test
npm run typecheck   # بعد npm ci في src/portals/admin
```

### خادم محلي للتجربة
`server/test/local-server.ts` يقدم بناء اللوحة و`/api/admin` على `127.0.0.1:4175` بمخزن في الذاكرة ومصادر وهمية. للاختبار فقط: حساباته وكلمة مروره ومفتاحه مكتوبة في الملف.
```
cd src/portals/admin
npx vite build --outDir dist-local && node --import tsx server/test/local-server.ts
```
