# بناء وتشغيل ونشر: تولاها أعمال

**حدود ما تحقق:** نسخة الويب تُبنى وتُختبر في هذه البيئة. مشروعا Android وiOS مولَّدان ومضبوطان، و**لم يُبنَ أي منهما ولم يُشغَّل على أي جهاز** (رخصة Android SDK غير مقبولة هنا، ولا يوجد macOS).

## التقنية

Capacitor 9: يغلّف كود البوابة نفسه (React) داخل تطبيق أصلي، وملفاته مضمَّنة في الحزمة لا محمَّلة من الموقع.

- **السبب:** كود واحد للويب والمتجرين، والشاشات والصلاحيات والاختبارات لا تتكرر.
- **الحدود:** لا تنبيهات خلفية بعد (تحتاج FCM وAPNs ومسارًا في الخادم)، ولا يسجّل التطبيق المثبّت الدخول على الخادم الحي حتى يُتفق على نقل الجلسة ([API_GAPS](API_GAPS.md)).
- **المعرّف:** `com.tawallaha.business`، ونسخة التجربة على Android `com.tawallaha.business.demo`. لم أجد معرّفًا آخر في المستودع يتعارض معهما. لم يُحجز أي منهما في المتجرين.
- **روابط فتح التطبيق:** `tawallahabusiness://open/requests/<id>` و`/tasks` و`/notifications` فقط.

## المتطلبات

| للبناء | المطلوب |
| --- | --- |
| الويب | Node 22 أو أحدث، و`npm ci` في جذر المستودع |
| الجوال (الخطوتان معًا) | Node 24 أو أحدث (شرط أدوات Capacitor)، و`npm ci` في `src/portals/partner/mobile` |
| Android | Android Studio 2026.1.4 أو أحدث، SDK 37، JDK 21. أقل إصدار مدعوم Android 8 (API 26) |
| iOS | macOS وXcode 27. أقل إصدار مدعوم iOS 16، آيفون وآيباد |

## الويب

من جذر المستودع:

```sh
npm ci
npx vite build -c src/portals/partner/vite.config.ts   # الناتج: dist/partner-portal
npx tsc --noEmit
npx tsx --test server/partner/*.test.ts src/portals/partner/tests/*.test.ts
PW_CHANNEL=chromium npx playwright test -c e2e/partner/playwright.config.ts
```

## Android

```sh
cd src/portals/partner/mobile
npm ci
npm run android:demo   # APK ببيانات مصطنعة: android/app/build/outputs/apk/debug/
npm run android:live   # AAB غير موقَّع: android/app/build/outputs/bundle/release/
```

يرفض البناء خلط النوعين: نسخة المتجر لا تقبل ملفات التجربة، والعكس.

## iOS

```sh
cd src/portals/partner/mobile
npm ci
npm run ios:demo   # يفتح Xcode ببيانات مصطنعة (Debug فقط)
npm run ios:live   # يفتح Xcode على النسخة الحقيقية، ومنه Archive
```

خطوة «Guard release» توقف أي بناء Release لا يحمل الملفات الحقيقية. نسخة التجربة على iOS تحمل المعرّف نفسه، فتحل محل النسخة الحقيقية على الجهاز الذي تُثبَّت عليه.

## التوقيع

لا مفاتيح ولا ملفات توقيع في المستودع، ولا تُضاف إليه.

- **Android:** مفتاح رفع (upload key) ينشئه المالك ويحفظه خارج Git، مع تفعيل Play App Signing.
- **iOS:** حساب Apple Developer للمنشأة، وتوقيع Xcode التلقائي بفريق المالك.
- رقم الإصدار الحالي 1.0 (1) في `android/app/build.gradle` وفي إعدادات هدف Xcode.

## ما يلزم قبل رفع أي متجر

| البند | الحالة |
| --- | --- |
| تسجيل دخول يعمل من التطبيق المثبّت | **مانع:** ينتظر اتفاق نقل الجلسة |
| حذف الحساب من داخل التطبيق، ورابط ويب لطلب الحذف (Google) | **مانع:** الزر مخفي لأن الخادم لا يدعمه |
| سياسة الخصوصية | التطبيق يربط `https://tawallaha.com/privacy`؛ يراجع المالك أنها تغطي تطبيق الشركاء |
| نماذج خصوصية البيانات في المتجرين | تُعبَّأ بعد تثبيت الربط |
| حساب تجريبي لمراجع المتجر يدخل دون رمز واتساب شخصي | يحتاج الخادم |
| لقطات الشاشة ووصف المتجر | لم تُجهَّز؛ الموجود في `screenshots/` من محاكاة الويب فقط |
| Android: مستوى API المستهدف 36 أو أعلى | متحقق (37) |
| Android: إن كان حساب Play شخصيًا أُنشئ بعد 13-11-2023 فيلزم اختبار مغلق بـ 12 مختبرًا قبل الإنتاج | يتأكد المالك من نوع الحساب |
| iOS: من أبريل 2027 يُبنى بحزمة iOS 27 (Xcode 27) | المشروع يفترضها أصلًا |

المصادر (اطُّلع عليها 2026-12-29): [مستوى API](https://support.google.com/googleplay/android-developer/answer/11926878)، [اختبار الحسابات الشخصية](https://support.google.com/googleplay/android-developer/answer/14151465)، [حذف الحساب في Google](https://support.google.com/googleplay/android-developer/answer/13327111)، [حذف الحساب في Apple](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion)، [متطلبات Apple](https://developer.apple.com/news?id=k1mtkt1k).
