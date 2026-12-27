# التسليم

## التشغيل
```
cd src/portals/admin
npm install
npm run dev:demo      # تطوير بالوضع التجريبي المنفصل
npm run dev           # تطوير بوضع الخادم على /admin/ (يلزم /api/admin)
npm run build         # بناء الخادم (الافتراضي) في dist
npm run build:demo    # بناء تجريبي في dist-demo
npm test
npm run e2e           # يلزم Chromium: npx playwright install chromium
```
معاينة تجريبية بملف واحد: `npx vite build --mode preview-file`.

### الوضعان
يُختار الوضع **وقت البناء** فقط. البناء الافتراضي لا يضم كود التجربة ولا بياناتها ولا حساباتها، فلا يوجد ما يُرجع إليه عند انقطاع الخادم. للنشر يستخدم `dist` فقط، ولا يُنشر `dist-demo`.

الدخول التجريبي: اختر دورًا من القائمة؛ كلمة المرور التجريبية ورمز التحقق يظهران على الشاشة. الجلسة التجريبية في الذاكرة وتنتهي بإعادة تحميل الصفحة.

تجربة الدعوة: ادخل بدور المالك، «الموظفون والصلاحيات» ← «دعوة موظف» (`الاسم | بريد وهمي | viewer`)، اخرج، ثم «تفعيل الحساب لأول مرة» واختر الدعوة المعلقة. لا يرسل أي بريد. كل ذلك يزول بإعادة تحميل الصفحة.

رمز QR في التجربة يحمل مفتاحًا عشوائيًا وهميًا يولد داخل الصفحة. يمكن مسحه بتطبيق مصادقة وإدخال رمزه، أو استعمال الرمز التجريبي الظاهر. **دخول الموظف بعد ذلك يبقى بالرمز التجريبي الظاهر** لا برمز التطبيق، فاحذف الحساب من التطبيق بعد التجربة.

## طبقة الخادم
في `src/portals/admin/server`، باختباراتها وحزمتها. التفاصيل في `SERVER.md`، ومنها المدخل `host.ts` على `https://tawallaha.com/admin/`. لم يُنشر منها شيء في هذا العمل. `GET /snapshot` والقوائم وتفاصيل الطلب منفذة، وطرف ربطها الخاص في `host.ts`، دون مصدر حقيقي. للمراجعة: `server/binding.ts` و`ops/admin/verify-source.mjs`.

**للوكيل الرئيسي:** `READ_BINDING.md` هو عقد ربط القراءة. أول ناقص فيه: لا فهرس يسرد الطلبات أو المستخدمين في خادم واتساب.

## الفرع
العمل على `feature/admin-console`، ولا دمج في `main`. الفرع لا يحوي `package.json` في الجذر، ففحوصه هي ما في `ops/admin/README.md` و`npm run e2e` في `src/portals/admin`. فحوص الجذر تشغّل عند ضمه إلى `intelligence-engine`.

## الهوية TW-BRAND-01
الشعار في رأس اللوحة (`src/assets/friend.webp`، الأصل نفسه بلا قص). تطبيقه في بوابة الشركاء ليس ضمن ملكية هذا العمل. ويظهر أيضًا في شاشة دخول الإدارة.

## تنبيهات
- **لا تنشر اللوحة على الإنترنت** قبل أن ينفذ الخادم المصادقة وفرض الصلاحيات (API_REQUIREMENTS.md). شاشة الدخول وحدها ليست حماية.
- `DemoAdminApi` يعمل داخل المتصفح وليس حماية.
- لم تُحفظ أي تغييرات على الخادم أو المحرك أو الشركاء أو تطبيق الأفراد.
- لم يُنشأ مفتاح ولا خدمة ولا قاعدة بيانات.

## طلب مراجعة الكود: أهم ما يُراجع
`shared/contracts/admin/permissions.ts` · `src/auth/gate.tsx` و`login.tsx` و`invite.tsx` و`watch.ts` · `vite.config.ts` (فصل الوضعين) · `src/api/demo.ts` (قواعد يجب أن يعيدها الخادم) · `src/api/http.ts` · `src/ui/base.tsx` (`ActionButton`) · `shared/contracts/admin/overview.ts` و`server/snapshot.ts` و`src/pages/dashboard.tsx` · `shared/contracts/admin/records.ts` و`server/records.ts` و`server/redact.ts`.

## تشغيل اختبارات المتصفح
من `src/portals/admin` بعد `npm ci`: الأمر `npm run e2e`، وفي Chrome المثبت `npm run e2e:chrome`. من جذر المستودع: `npm --prefix src/portals/admin run e2e`. لا تستعمل `npx playwright` من الجذر، فقد يشغّل نسخة أخرى. لا يلزم أي تعديل في الجذر، وأي حزمة جديدة للاختبارات تضاف إلى `e2e/admin/deps.ts`.
