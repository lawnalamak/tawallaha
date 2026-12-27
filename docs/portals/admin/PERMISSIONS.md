# الصلاحيات

مولد من `shared/contracts/admin/permissions.ts`. 🔒 = يتطلب جلسة بعامل ثانٍ.

| الصلاحية | المالك | المدير العام | مدير العمليات | موظف العمليات | الدعم الفني | مسؤول الشركاء | مسؤول الجودة | المسؤول المالي | قراءة فقط |
|---|---|---|---|---|---|---|---|---|---|
| `dashboard.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `requests.view` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| `requests.intervene` | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — |
| `requests.cancel` 🔒 | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `pii.reveal` 🔒 | ✓ | ✓ | ✓ | — | ✓ | — | — | — | — |
| `users.view` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | ✓ |
| `users.block` 🔒 | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `privacy.manage` 🔒 | ✓ | ✓ | — | — | — | — | — | — | — |
| `partners.view` | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | ✓ |
| `partners.review` | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `partners.suspend` 🔒 | ✓ | ✓ | — | — | — | ✓ | — | — | — |
| `ai.view` | ✓ | ✓ | ✓ | — | — | — | ✓ | — | — |
| `ai.playground` | ✓ | ✓ | — | — | — | — | ✓ | — | — |
| `comms.view` | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ |
| `finance.view` | ✓ | ✓ | — | — | — | — | — | ✓ | — |
| `finance.budgets` 🔒 | ✓ | ✓ | — | — | — | — | — | ✓ | — |
| `support.view` | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| `support.manage` | ✓ | ✓ | ✓ | — | ✓ | — | — | — | — |
| `staff.view` | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `staff.manage` 🔒 | ✓ | — | — | — | — | — | — | — | — |
| `audit.view` | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| `system.view` | ✓ | ✓ | ✓ | — | — | — | — | — | ✓ |

## الإجراءات
| الإجراء | الصلاحية |
|---|---|
| `request.assign` | `requests.intervene` |
| `request.retry` | `requests.intervene` |
| `request.takeover` | `requests.intervene` |
| `request.resolve` | `requests.intervene` |
| `request.cancel` | `requests.cancel` |
| `user.block` | `users.block` |
| `user.unblock` | `users.block` |
| `user.delete` | `privacy.manage` |
| `partner.verify` | `partners.review` |
| `partner.reject` | `partners.review` |
| `partner.suspend` | `partners.suspend` |
| `partner.reinstate` | `partners.suspend` |
| `ticket.assign` | `support.manage` |
| `ticket.resolve` | `support.manage` |
| `staff.setRole` | `staff.manage` |
| `staff.disable` | `staff.manage` |
| `session.revoke` | `staff.manage` |
| `staff.add` | `staff.manage` |
| `staff.reinvite` | `staff.manage` |
| `role.setPermission` | `staff.manage` |
| `ticket.note` | `support.manage` |
| `budget.set` | `finance.budgets` |

## قواعد يفرضها الخادم
1. التحقق من الصلاحية في كل طلب؛ إخفاء الأزرار ليس حماية.
2. بيانات الاتصال مقنّعة افتراضيًا، واسم الفرد لا يُرسل أصلًا، والكشف بصلاحية وعامل ثانٍ وسبب ويُسجل.
3. البحث يطبق على القيم المقنّعة حتى لا يُستدل على المخفي.
4. دور المالك ثابت، و`staff.manage` لا يُمنح لغيره، ولا يعطل المرء نفسه أو يغير دوره.
5. كل رفض يُسجل في سجل التدقيق.

> في النسخة التجريبية تطبق هذه القواعد داخل المتصفح، فهي **ليست حدًا أمنيًا**.
