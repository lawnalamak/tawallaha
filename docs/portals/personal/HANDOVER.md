# التسليم

## التشغيل
```bash
npm ci
npx vite -c src/portals/personal/vite.config.ts          # http://127.0.0.1:4320
npx vite build -c src/portals/personal/vite.config.ts    # الناتج: src/portals/personal/dist
npx tsx --test e2e/personal/*.unit.ts
npx playwright test -c e2e/personal/playwright.config.ts # يحتاج Chrome
```
للربط الحقيقي: `VITE_PERSONAL_API=/api/personal` عند البناء.

## ما الذي تغيّر
ملفات جديدة فقط داخل `src/portals/personal/` و`shared/contracts/personal/` و`e2e/personal/` و`docs/portals/personal/`.
لا تعديل على لوحة الإدارة أو الشركاء أو المحرك أو خادم واتساب أو الموقع المنشور، ولا مكتبات أو مفاتيح جديدة.

## ما يحتاجه الوكيل الرئيسي
1. تنفيذ `API_REQUIREMENTS.md`.
2. إضافة خطوة بناء ونشر للتطبيق (غير موجودة في `npm run build`)، وتقديمه على نطاق الواجهة البرمجية.
3. ترويسات أمان عند الاستضافة (CSP تسمح بـ `blob:` للصوت والصور).
4. إضافة `e2e/personal` إلى CI إن رغبتم.
5. قرار مصير `src/Personal.tsx` بعد الربط.

## ما يمنع الرفع إلى Google Play
1. نشر الواجهة على `/app/` والواجهة البرمجية على `/api/personal` و`assetlinks.json` (كلها `404`).
2. مزود بريد لرموز الدخول، وحساب مراجعة.
3. توقيع الحزمة بمفتاح رفع يحتفظ به المالك، ثم بصمة شهادة توقيع Play في `assetlinks.json`.
4. اختبار الدخول والطلبات والمرفقات والحذف على جهاز أندرويد حقيقي.
5. تحديث سياسة الخصوصية بما يجمعه التطبيق، ثم نموذج أمان البيانات ومواد المتجر.

تفاصيل المتجر ونصوصه في `STORE.md`.

## قبل أي إطلاق
المعاينة **تجريبية**: لا تبحث ولا تتواصل ولا تحجز. راجع قيد واتساب في `MASTER_PLAN.md`
والقرارات المعلقة في `DECISIONS.md`. لا دمج في `main` ولا نشر إنتاجي دون مراجعة.
