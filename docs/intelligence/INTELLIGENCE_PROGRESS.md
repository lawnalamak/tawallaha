# سجل التقدم

آخر تحديث (2026-12-26): استُلم f6f88a0 ودُمجت الوحدة في مسار واتساب خلف `INTELLIGENCE=on`. اختبارات المشروع 125/125 واختبارات الوحدة 18/18 بمحاكاة النموذج. بناء Worker التجريبي (dry-run) نجح. لا اختبار حي ولا نشر.
## 2026-12-26
- فرع `intelligence-engine`. الملفات: `server/intelligence/**` و `docs/intelligence/**` فقط.
- `npm test`: 12/12. `typecheck` و `format:check`: ناجحان.
- `npm run eval`: يحمل 76 سيناريو؛ تقييم النموذج معلق.
- أضيف: matching وnegotiation وmemory وtranslation ومحول OpenAI. `npm test`: 18/18.
- اكتشاف: يوجد بوت منشور `tawallaha-wa-pilot` (OpenAI، مصدره server/wa غير موجود في GitHub).
- التالي: رفع مصدر البوت والموقع الحالي إلى GitHub، ثم الدمج و تشغيل التقييم بمفتاح اختبار، ثم تحليل الإخفاقات حسب اللهجة.
