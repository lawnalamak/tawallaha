# غلاف أندرويد — `com.tawallaha.personal`

‏TWA يفتح `https://tawallaha.com/app/`. لا كود Java ولا Kotlin ولا صلاحيات؛ المكتبة
`androidbrowserhelper` تفعل الباقي.

## البناء

سحابيًا فقط، بملف التشغيل `.github/workflows/personal-android-bundle.yml`. طريقة تشغيله وتوقيع الحزمة في
`docs/portals/personal/STORE.md`. لا يوجد Gradle wrapper في المستودع (ملفه ثنائي)، والملف يثبّت Gradle 8.13.

## قبل أن يعمل كتطبيق

- `/app/` منشور، وإلا فتح على صفحة خطأ.
- `assetlinks.json` يعلن بصمة شهادة التوقيع (`PLAY_CERT_SHA256` في الخادم)، وإلا ظهر شريط المتصفح.

## الفحص دون SDK

`e2e/personal/android.unit.ts` يطابق الإعدادات مع `STORE.md` وmanifest التطبيق، و`android-bundle.unit.ts` يختبر
فاحص الحزمة على ناتج دمج حقيقي محفوظ في `e2e/personal/fixtures/`. من غيّر المشروع أو اعتمادياته حدّث ذلك الملف.
الأيقونات من `e2e/personal/brand.icons.ts`.
