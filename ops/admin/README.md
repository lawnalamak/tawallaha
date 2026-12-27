# لوحة إدارة تولاها

هذا الفرع يحفظ مصدر لوحة الإدارة واختباراتها وإعدادات الربط للمراجعة. لا يغيّر الموقع المنشور. مصدر الواجهة والخادم في `src/portals/admin`، وعقد البيانات في `shared/contracts/admin`. تضم حزمة الإنتاج اتصالًا مباشرًا بمسار `/api/admin`. وضع العرض للاختبارات المنفصلة وحدها.

## التحقق في بيئة عمل سحابية معزولة

```sh
(cd src/portals/admin && npm ci && npm test && npm run build -- --base=/admin/ --outDir ../../../dist/admin-site/admin && cd server && npm run typecheck && npm test)
(cd ops/admin && npm install --ignore-scripts --no-save --no-package-lock esbuild@0.28.2 miniflare@4.20260329.0 zod@4.6.7)
node ops/admin/verify-store.mjs
node ops/admin/verify-host.mjs .
node ops/admin/verify-source.mjs .
(cd src/portals/admin && npx playwright install chromium)
node ops/admin/verify-browser.mjs .
# الدليل: يقرأ كود واتساب من فرعه إلى مجلد مؤقت دون تعديله (zod أعلاه له)
git fetch origin intelligence-engine && wa="$(mktemp -d)" && git archive FETCH_HEAD server wrangler.tawallaha.jsonc | tar -x -C "$wa"
node ops/admin/verify-directory.mjs . "$wa"
```

تستخدم اختبارات الربط مخزنًا معزولًا وحسابًا مؤقتًا وتمنع اتصالات المزوّدين الخارجية. لا تستعمل أسرار الإنتاج في الاختبارات. ملفات الاختبار والبناء والحزم وسجلات المتابعة لا تُرفع إلى المستودع.

## حالة الربط

تسجيل الدخول يعتمد على دعوة لمرة واحدة وكلمة مرور وتطبيق مصادقة. لا يوجد تسجيل عام للمالك. تحفظ إعدادات المالك ومفتاح حماية المصادقة في مخزن أسرار الخدمة فقط. خادم الهوية منفصل عن خدمة واتساب. تعرض الواجهة سجلات الدخول والجلسات الفعلية لمن يملك الصلاحية. مصادر الطلبات والأفراد والشركاء تُقرأ من ربط خدمة خاص اختياري (`ADMIN_SOURCE`، انظر `docs/portals/admin/READ_BINDING.md`). للشركاء قارئ لدليل واتساب (`src/portals/admin/wrangler.admin-read.jsonc`) لم يُنشر ولم يُركّب، وقراءته جزئية. الطلبات والأفراد بلا مصدر. إرسال دعوات الموظفين يحتاج الربط قبل إتاحته.

ملف `wrangler.web.jsonc` يصف الربط المقترح مع الموقع. يحتاج نسخة الموقع المستقل المطابقة للإنتاج تحت `release/tawallaha-independent` وهي خارج هذا الفرع. لا يُنشر هذا الملف من الفرع مباشرة. يخص مسارات الإدارة فقط. 
