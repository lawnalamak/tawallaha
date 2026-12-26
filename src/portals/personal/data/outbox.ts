/** قواعد عزل الرسائل المنتظرة بين الحسابات. منطق صرف يُختبر دون واجهة. */
import type { Command } from '../../../../shared/contracts/personal'

export type Queued = Extract<Command, { type: 'message.send' }> & {
  at: string
  failed?: boolean
  /** الحساب الذي كُتبت الرسالة بجلسته. غيابه: كُتبت دون جلسة. */
  owner?: string
}

/** identity: معرف الحساب من آخر تحقق ناجح، أو null للضيف. */
export const owns = (item: Queued, identity: string | null) => (item.owner ?? null) === identity

/** لا يُرسل شيء قبل تحقق ناجح من الجلسة، ولا يُرسل إلا ما كُتب لصاحبها. */
export const nextToSend = (queue: Queued[], identity: string | null, verified: boolean) =>
  verified ? queue.find((item) => !item.failed && owns(item, identity)) : undefined

/** رسائل الضيف لا تنتقل إلى حساب إلا بطلب صريح من صاحبه. */
export const unclaimed = (queue: Queued[], identity: string | null) =>
  identity ? queue.filter((item) => !item.owner) : []

export const visible = (queue: Queued[], identity: string | null, verified: boolean) =>
  queue.filter((item) => owns(item, identity) || (!item.owner && !verified))
