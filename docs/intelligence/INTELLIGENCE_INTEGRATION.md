# الدمج (للوكيل الرئيسي)
```ts
import { whatsappIntelligence } from './wa/intelligence.js'
const handle = whatsappIntelligence(env)
const out = await handle({ userId, message, now: new Date().toISOString(), history, tasks, evidence, permissions, capabilities })
```
- البوت الحالي يستخدم OpenAI: استعمل `openaiProvider({ apiKey, model })`.
- احفظ `out.tasks`. نفذ `out.actions` فقط بعد التحقق، واطلب موافقة المستخدم عند `requiresApproval`.
- أضف نتيجة كل تنفيذ فعلي إلى `evidence` في الرسالة التالية.
- مرر بيانات المستخدم نفسه فقط.
- يستعمل المحرك crypto.randomUUID المتاح في Workers، دون تفعيل توافق Node.
- التراجع: إزالة الاستدعاء؛ لا تغييرات على ملفات مشتركة.
- تنبيه: ملفات الموقع المنشور ضمن release/tawallaha-independent فقط، قبل الدمج في `main` تأكد أن النشر لا يعرض `server/` و `docs/` للعامة.
