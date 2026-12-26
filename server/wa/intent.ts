import { digits } from './tasks.js'
import type { Budget } from './prices.js'

// Never carry the buyer's price ceiling into discovery or the provider-facing description.
export function quoteScope(raw: string, budget?: Budget) {
  const core = raw
    .replace(/^(?:نشر (?:إطار|اطار|كفر)|بنشر (?:إطار|اطار|كفر)) متنقل/u, 'بنشر متنقل')
    .replace(
      /(?:^|[،,\s])(?:و?ب?ميزاني(?:ه|ة|تي|ة الطلب)|حدي|(?:my )?budget(?: is| of)?)\s*[:=]?\s*[\p{Nd}.,٫٬]+\s*(?:ريال سعودي|ريالات|ريال|درهم إماراتي|دولار أمريكي|ر\.س|[a-z]{3})(?=$|[\s،,.])/giu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .replace(/^[،, ]+|[،, ]+$/g, '')
    .trim()
  if (
    budget &&
    digits(core)
      .replace(/[,٬]/g, '')
      .split(/[^\d.]+/)
      .some((n) => Number(n) === budget.amount)
  )
    return ''
  return core
}

const compact = (s: string) =>
  digits(s)
    .toLowerCase()
    .replace(/(?<=\d)[,٬](?=\d{3})/gu, '')
    .replace(/أ|إ/g, 'ا')
export function contradictsRequest(query: string, reply: string) {
  const q = compact(query)
  const r = compact(reply)
  const years = (s: string) => s.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu) ?? []
  const requestedYears = years(q)
  if (
    requestedYears.length === 1 &&
    years(r).length &&
    !years(r).some((y) => requestedYears.some((x) => x === y))
  )
    return true
  const sides = ['شمال', 'جنوب', 'شرق', 'غرب', 'north', 'south', 'east', 'west']
  const direction = (s: string) =>
    sides.filter((side) => s.split(/\s+/).some((w) => w === side || w === 'ب' + side))
  const zone = direction(q)
  if (zone.length === 1 && direction(r).some((w) => w !== zone[0])) return true
  if (
    /غرفتين|غرفتان|2 غرف|2[ -]bed/.test(q) &&
    (/ستو?[دذ]يو|استديو|غرفه واحده|غرفة واحدة|studio|1[ -]bed/.test(r) ||
      !/غرفتين|غرفتان|2 غرف|2[ -]bed/.test(r))
  )
    return true
  const limit = q.match(
    /(اقل من|تحت|بحد اقصى|لا يتجاوز|under|less than|up to|at most)\s*(\d+(?:\.\d+)?)\s*(الف|k\b)?/iu,
  )
  if (!limit) return false
  const max = Number(limit[2]) * (limit[3] ? 1000 : 1)
  const exclusive = /اقل من|تحت|under|less than/.test(limit[1])
  const prices = [...r.matchAll(/(\d+(?:\.\d+)?)\s*(الف|k\b)?\s*(ريال|ر\.س|درهم|sar|usd|aed|دولار)/giu)]
  return (
    !prices.length ||
    prices.some((m) => {
      const price = Number(m[1]) * (m[2] ? 1000 : 1)
      return price > max || (exclusive && price === max)
    })
  )
}
