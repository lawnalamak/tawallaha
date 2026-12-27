// Acknowledgement is only acceptance by Graph. Keep transport state separate from the conversation.
export type Receipt = 'sent' | 'failed' | 'delivered' | 'read'
export type Delivery = 'accepted' | Receipt
export type Link = { owner: string; ticket: string }
export type Entry = { id: string; at: number; status: Delivery; invite?: Link; reply?: boolean }
export type Outbox = {
  to: string
  text: string
  timestamp: number
  context?: string
  attempts: number
  next: number
  phase: 'ready' | 'sending'
  /** An unprompted note about the open request, moot once the customer closes it. */
  alert?: boolean
}

const rank = { accepted: 0, sent: 1, failed: 2, delivered: 3, read: 4 }
export function advances(current: Delivery | undefined, next: Receipt) {
  return current === undefined || rank[next] > rank[current]
}

export function record(entries: Entry[] | undefined, entry: Entry) {
  // Reserve space for invitations even if a busy provider also uses the assistant as a customer.
  const recent = (entries ?? []).filter((e) => e.id !== entry.id && entry.at - e.at < 86400000)
  const same = recent.filter((e) => Boolean(e.invite) === Boolean(entry.invite))
  if (same.length >= (entry.invite ? 24 : 32)) recent.splice(recent.indexOf(same[0]), 1)
  recent.push(entry)
  return recent
}

export function queue(to: string, text: string, timestamp: number, context?: string): Outbox {
  return { to, text, timestamp, context, attempts: 0, next: Date.now(), phase: 'ready' }
}

// Only retry a definite rate-limit rejection. A timeout or a 5xx may follow a successful send.
export function backoff(job: Outbox, httpStatus: number, now: number, expires: number) {
  if (httpStatus !== 429 || job.attempts < 1 || job.attempts >= 3) return false
  const next = now + (job.attempts === 1 ? 5000 : 30000)
  if (next >= expires) return false
  job.phase = 'ready'
  job.next = next
  return true
}

export function describe(
  failure: 'uncertain' | 'rejected' | undefined,
  status: Delivery | undefined,
  ar: boolean,
) {
  if (failure === 'uncertain')
    return ar
      ? 'ما تأكد إرسال آخر رد. ما أعدت التنفيذ احتياطًا.'
      : 'Last reply unconfirmed. I did not repeat the action.'
  if (failure === 'rejected' || status === 'failed')
    return ar
      ? 'تعذّر توصيل آخر رد. اكتب «وش صار» لمراجعة طلب العروض.'
      : 'Last reply failed. Type “Request status” to review your request.'
  if (status === 'delivered' || status === 'read')
    return ar ? 'واتساب أكّد وصول آخر رد لجهازك.' : 'WhatsApp confirmed delivery of the last reply.'
  if (status)
    return ar
      ? 'واتساب قبل آخر رد، وما تأكد وصوله لجهازك.'
      : 'Last reply accepted, delivery unconfirmed.'
  return ar ? 'ما عندي سجل لرد سابق.' : 'No previous reply on record.'
}
