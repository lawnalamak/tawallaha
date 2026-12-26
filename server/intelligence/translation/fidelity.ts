import { normalizeDigits } from '../languages/detect.js'

const numbers = (text: string) =>
  (normalizeDigits(text).match(/\d+(?:[.,:]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '')).sort()

/**
 * Prices, quantities and times must survive translation. Returns the digits that differ.
 * Numbers written as words are not detected.
 */
export function numberDrift(
  source: string,
  translation: string,
): { lost: string[]; added: string[] } {
  const remaining = numbers(translation)
  const lost: string[] = []
  for (const n of numbers(source)) {
    const at = remaining.indexOf(n)
    if (at === -1) lost.push(n)
    else remaining.splice(at, 1)
  }
  return { lost, added: remaining }
}
