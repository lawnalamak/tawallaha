import { digits, minute, type Collection, type Offer } from './tasks.js'
import { difference } from './prices.js'

// Relative estimates start at submission. Never turn "after sunset" into an invented time.
export function duration(raw: string) {
  const s = digits(raw.trim().toLowerCase())
    .replace(/ة/g, 'ه')
    .replace(/^(?:بعد|خلال|في غضون|within|in)\s+/u, '')
  if (/^(?:ساعة|ساعه|an hour|one hour)$/u.test(s)) return 60
  if (/^(?:ساعتين|ساعتان|two hours)$/u.test(s)) return 120
  if (/^(?:نص|نصف) ساعه$|^half an hour$/u.test(s)) return 30
  if (s === 'ربع ساعه') return 15
  const m = s.match(/^(\d{1,3})\s*(دقيقه|دقايق|دقائق|د|min(?:ute)?s?|ساعه|ساعات|h(?:ou)?rs?|h)$/u)
  if (!m || !Number(m[1])) return
  return Number(m[1]) * (/^[سh]/.test(m[2]) ? 60 : 1)
}
export function eta(o: Offer) {
  const minutes = duration(o.slot)
  return minutes && o.submittedAt ? o.submittedAt + minutes * minute : undefined
}
export function fastest(c: Collection, now: number, question = '') {
  const ar = c.language === 'ar'
  const available = c.offers.filter((o) => !o.withdrawn)
  const timed = available
    .flatMap((o) => {
      const at = eta(o)
      return at && at > now ? [{ o, at }] : []
    })
    .sort((a, b) => a.at - b.at)
  if (!timed.length)
    return ar
      ? 'ما عندي وقت وصول محدد وساري أقدر أقارن عليه.'
      : 'No current arrival estimates I can compare.'
  const { o, at } = timed[0]
  const within = question.match(/(?:خلال|في غضون|within)\s+(.+?)[؟?.!]*$/iu)?.[1]
  const limit = within && duration(within)
  const remaining = Math.ceil((at - now) / minute)
  const n = c.offers.indexOf(o) + 1
  const lines = [
    ar
      ? 'أقرب وقت مقدّر من العروض المحددة · #' + n + ' ' + o.name + ' خلال ' + remaining + ' دقيقة تقريبًا'
      : 'Earliest timed estimate · #' + n + ' ' + o.name + ' in about ' + remaining + ' min',
  ]
  if (limit && remaining > limit)
    lines.push(ar ? 'يتجاوز المهلة اللي طلبتها.' : 'Outside your requested window.')
  const money = o.price + ' ' + o.currency
  lines.push(
    (o.kind === 'visit' ? (ar ? 'كشف فقط · ' : 'Visit only · ') : ar ? 'إجمالي · ' : 'Total · ') + money,
  )
  const cheaper = available
    .filter(
      (p) =>
        p.kind === o.kind &&
        p.currency === o.currency &&
        p.price < o.price &&
        (!eta(p) || eta(p)! > now),
    )
    .sort((a, b) => a.price - b.price)[0]
  if (cheaper) {
    const delta = (Math.round(o.price * 100) - Math.round(cheaper.price * 100)) / 100
    lines.push(
      (ar ? 'يزيد عن العرض #' : 'More than #') +
        (c.offers.indexOf(cheaper) + 1) +
        ' · ' +
        delta +
        ' ' +
        o.currency +
        ' (' +
        cheaper.slot +
        ')',
    )
  }
  if (c.budget?.currency === o.currency && o.kind === 'total')
    lines.push(difference(o.price, c.budget, ar))
  if (timed.length < available.length)
    lines.push(ar ? 'استبعدت المواعيد المبهمة أو اللي مر وقتها.' : 'Unclear or elapsed times excluded.')
  return lines.join('\n')
}
export const speedQuestion =
  /(?:[أا]سرع|[أا]قرب (?:واحد|عرض|موعد|وقت)|(?:مين|من|وش اللي|[أا]ي عرض).{0,24}(?:يلحق|يوصل|يجي|متاح)|fastest|soonest|earliest|who can (?:come|arrive))/iu
