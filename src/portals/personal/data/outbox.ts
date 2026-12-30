/** قواعد عزل الرسائل المنتظرة بين الحسابات. منطق صرف يُختبر دون واجهة. */
import type { Command } from '../../../../shared/contracts/personal'

export type Queued = Extract<Command, { type: 'message.send' }> & {
  at: string
  failed?: boolean
  /** الحساب الذي كُتبت الرسالة بجلسته. غيابه: كُتبت دون جلسة. */
  owner?: string
  /** كُتبت دون جلسة بعد انتهاء جلسة هذا الحساب (لا بخروجه)، فلا يراها ولا يأخذها غيره. */
  after?: string
  /**
   * كُتبت دون جلسة في هذه النسخة. بلا حساب ولا `after` ولا هذه العلامة: من نسخة سابقة على جهاز
   * دخله حساب، فصاحبها مجهول: لا تُعرض ولا تُرسل ولا تُمسح.
   */
  guest?: boolean
}

/** آخر حساب انتهت جلسته على هذا الجهاز دون خروج، إلى أن يتأكد حساب من جديد. */
export const ENDED = 'ended'
/** مسودة من دون جلسة. غير مفتاح النسخ السابقة `draft`، فلا يصلها تبويب قديم ولا يُقرأ ما كتبه. */
export const GUEST_DRAFT = 'draft.guest'

/** مفتاح لكل رسالة على الجهاز، فلا يكتب تبويب فوق رسائل تبويب آخر. */
export const OUTBOX = 'outbox:'
export const outboxKey = (id: string) => OUTBOX + id

/** identity: معرف الحساب من آخر تحقق ناجح، أو null للضيف. */
export const owns = (item: Queued, identity: string | null) =>
  identity !== null ? item.owner === identity : !item.owner && !item.after && !!item.guest

/** لا يُرسل شيء قبل تحقق ناجح من الجلسة، ولا يُرسل إلا ما كُتب لصاحبها. */
export const nextToSend = (queue: Queued[], identity: string | null, verified: boolean) =>
  verified ? queue.find((item) => !item.failed && owns(item, identity)) : undefined

/** رسائل الضيف لا تنتقل إلى حساب إلا بطلب صريح من صاحبه. */
export const unclaimed = (queue: Queued[], identity: string | null) =>
  identity
    ? queue.filter((item) => !item.owner && (item.after ? item.after === identity : item.guest))
    : []

/**
 * قبل تأكيد الجلسة (انقطاع أو 401 أو 404 أو 503) لا تظهر رسائل حساب محفوظة على الجهاز،
 * إلا ما كُتب في هذه الصفحة نفسها (typed)، فكاتبه أمامها.
 */
export const visible = (
  queue: Queued[],
  identity: string | null,
  verified: boolean,
  typed: ReadonlySet<string> = new Set(),
) => queue.filter((item) => (verified ? owns(item, identity) : owns(item, null) || typed.has(item.id)))
