import { CURRENCIES, toLatinDigits, type Currency } from '../../../../shared/contracts/partner'

export type ImportRow = {
  name: string
  unit: string
  price: number
  minPrice: number
  currency: Currency
}

/**
 * Parses a pasted or uploaded list, one item per line: name, price, min price, unit, currency.
 * Comma, Arabic comma, semicolon or tab separated. A header line is skipped.
 */
export function parseCatalog(text: string, fallback: Currency = 'SAR') {
  const rows: ImportRow[] = []
  const errors: number[] = []
  const number = (v: string) => {
    const s = toLatinDigits(v).replace('٫', '.').trim()
    return /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Number(s) : null
  }
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return
    const [name = '', rawPrice = '', rawMin = '', unit = '', rawCurrency = ''] = line
      .split(/[,،;\t]/)
      .map((c) => c.trim())
    const price = number(rawPrice)
    if (index === 0 && price === null) return
    const minPrice = rawMin ? number(rawMin) : price
    const currency = (rawCurrency.toUpperCase() || fallback) as Currency
    if (
      name.length < 2 ||
      name.length > 80 ||
      price === null ||
      minPrice === null ||
      minPrice > price ||
      unit.length > 30 ||
      !CURRENCIES.includes(currency)
    )
      errors.push(index + 1)
    else rows.push({ name, unit, price, minPrice, currency })
  })
  return { rows: rows.slice(0, 300), errors }
}
