# التسليم

## للمطورين: التشغيل للفحص

ليست من خطوات النشر؛ النشر والبناء سحابيان (انظر أدناه).

```bash
npm ci
npx vite -c src/portals/personal/vite.config.ts                    # http://127.0.0.1:4320
npx vite build -c src/portals/personal/vite.config.ts              # الإنتاج: src/portals/personal/dist
npx vite build -c src/portals/personal/vite.config.ts --mode simulator  # اختبار فقط: dist/personal-simulator
npx tsx --test e2e/personal/*.unit.ts
npx playwright test -c e2e/personal/playwright.config.ts # يحتاج Chrome
```

كل بناء يتصل بالخادم الحقيقي على `/api/personal` افتراضيًا (`VITE_PERSONAL_API` لتغيير العنوان فقط). المحاكي لا
يدخل إلا بـ`--mode simulator` (بما فيه `vite` للتطوير دون خادم)، وله قاعدة تخزين منفصلة. لا يُنشر ناتجه.

## ما الذي تغيّر

`src/portals/personal/`، `shared/contracts/personal/`، `server/personal/`، `e2e/personal/`، `docs/portals/personal/`،
و`wrangler.personal.jsonc`. لا تعديل على لوحة الإدارة أو الشركاء أو المحرك أو خادم واتساب أو الموقع المنشور،
ولا اشتراكات أو مفاتيح جديدة.

## لمسؤول `release/personal-web`

1. دمج `feature/personal-app` (الهوية وإصلاحا الرمز والتبويبات والعودة إلى صفحة الحذف)؛ لا تعارض مع `0fabbcd`.
2. `git apply docs/portals/personal/release/personal-web-availability.patch`.
3. `bash e2e/personal/release-check.sh <رقم الإصدار>` قبل الدمج للتأكد.

## المطلوب من غيرنا

1. **المالك:** وضع أسرار الخدمة المنشورة (انظر «النشر» في `API_REQUIREMENTS.md`).
2. **مالك واتساب:** مراجعة `wa-link.patch` وتطبيقه.
3. قرار مصير `src/Personal.tsx` بعد الإطلاق.

## ما يمنع الرفع إلى Google Play

1. الخدمة منشورة على `tawallaha.com` دون أسرار: مفتاحا Resend وOpenAI وحساب المراجعة، ثم اختباره.
2. بناء AAB وتوقيعه سحابيًا (يمنعه الآن قفل فوترة GitHub، ولا مفتاح رفع بعد)، ثم بصمة توقيع Play في `PLAY_CERT_SHA256`. انظر `STORE.md`.
3. اختبار الدخول والطلبات والمرفقات والحذف على أندرويد.
4. تعبئة أمان البيانات ونص المتجر في Play Console.

تفاصيل المتجر ونصوصه في `STORE.md`. لا دمج في `main`.
