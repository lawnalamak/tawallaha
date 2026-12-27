# غلاف أندرويد — `com.tawallaha.personal`

‏TWA يفتح `https://tawallaha.com/app/`. لا كود Java ولا Kotlin ولا صلاحيات؛ المكتبة
`androidbrowserhelper` تفعل الباقي.

## البناء (على جهاز فيه Android SDK وقبل صاحبه رخصته)

يحتاج JDK 17 أو أحدث، وGradle 8.13 أو أحدث، و`platforms;android-36`، و`ANDROID_HOME` مضبوطًا.

```
cd src/portals/personal/android
gradle :app:bundleRelease
```

الناتج `app/build/outputs/bundle/release/app-release.aab` **غير موقع**. يوقعه المالك بمفتاح الرفع
على جهازه؛ لا يدخل المفتاح ولا كلمته المستودع ولا المحادثة.

لا يوجد Gradle wrapper في المستودع (ملفه ثنائي). من أراده: `gradle wrapper` على جهاز البناء.

## قبل أن يعمل كتطبيق

- `/app/` منشور، وإلا فتح على صفحة خطأ.
- `assetlinks.json` يعلن بصمة شهادة التوقيع (`PLAY_CERT_SHA256` في الخادم)، وإلا ظهر شريط المتصفح.

## الفحص دون SDK

`npx tsx --test e2e/personal/android.unit.ts` يطابق الإعدادات مع `STORE.md` وmanifest التطبيق.
الأيقونات تُعاد بـ `npx tsx e2e/personal/android.icons.ts`.
