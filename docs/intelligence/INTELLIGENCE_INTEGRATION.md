# الدمج (للوكيل الرئيسي)
```ts
import { createEngine, anthropicProvider } from './intelligence/index.js'
const handle = createEngine({ provider: anthropicProvider({ apiKey: env.MODEL_KEY, model: env.MODEL_ID }) })
const out = await handle({ userId, message, now: new Date().toISOString(), history, tasks, evidence, permissions, capabilities })
```
- البوت الحالي يستخدم OpenAI: استعمل `openaiProvider({ apiKey, model })`.
- احفظ `out.tasks`. نفذ `out.actions` فقط بعد التحقق، واطلب موافقة المستخدم عند `requiresApproval`.
- أضف نتيجة كل تنفيذ فعلي إلى `evidence` في الرسالة التالية.
- مرر بيانات المستخدم نفسه فقط.
- يستخدم `node:crypto`؛ على Cloudflare Workers يلزم `nodejs_compat`.
- التراجع: إزالة الاستدعاء؛ لا تغييرات على ملفات مشتركة.
- تنبيه: المستودع موقع ثابت من الجذر؛ قبل الدمج في `main` تأكد أن النشر لا يعرض `server/` و `docs/` للعامة.
