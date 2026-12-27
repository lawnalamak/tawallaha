/**
 * The words and field names that are about the two ends of a trip. Kept without imports so that the
 * target guard can use them.
 */
export type End = 'from' | 'to'

const fromKey =
  /^(?:from|origin|pick_?up|source|من|الانطلاق|التحميل)(?![a-z])|origin|pickup|انطلاق|تحميل/i
const toKey =
  /^(?:to|drop_?off|destination|delivery|الى|إلى)(?![a-z])|destination|dropoff|وجه[ةه]|تنزيل|تسليم/i

/** The end a saved field stands for, from its name. */
export const endOf = (key: string): End | undefined => {
  const name = key.replace(/(?<=[a-z])(?=[A-Z])/g, '_')
  return fromKey.test(name) ? 'from' : toKey.test(name) ? 'to' : undefined
}

const reversal = /العكس|اعكس|the other way|\b(?:reverse|swap) (?:it|them)\b|الٹا|उल्टा|উল্টো/i
const keptWay = /(?:مو|مب|مش) (?:ال)?عكس|لا تعكس|\bnot the other way\b|\bdon'?t (?:reverse|swap)\b/i
/** «لا العكس»: the two ends are to change places. */
export const asksReversal = (message: string) => reversal.test(message) && !keptWay.test(message)
/** Words only a request with two ends can be about. */
export const aboutRoute = (message: string) =>
  asksReversal(message) ||
  /وجه[ةه]|وجهتي|الانطلاق|التحميل|destination|pickup|deliver/i.test(message)
