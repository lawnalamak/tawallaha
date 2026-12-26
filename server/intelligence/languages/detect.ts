export type Script =
  'arabic' | 'latin' | 'devanagari' | 'bengali' | 'ethiopic' | 'han' | 'cyrillic' | 'other'

const SCRIPTS: ReadonlyArray<[Script, RegExp]> = [
  ['arabic', /\p{Script=Arabic}/gu],
  ['latin', /\p{Script=Latin}/gu],
  ['devanagari', /\p{Script=Devanagari}/gu],
  ['bengali', /\p{Script=Bengali}/gu],
  ['ethiopic', /\p{Script=Ethiopic}/gu],
  ['han', /\p{Script=Han}/gu],
  ['cyrillic', /\p{Script=Cyrillic}/gu],
]

/** A cheap hint for the prompt and for fallbacks. The model decides the language. */
export function dominantScript(text: string): Script {
  let best: Script = 'other'
  let max = 0
  for (const [script, pattern] of SCRIPTS) {
    const count = text.match(pattern)?.length ?? 0
    if (count > max) [best, max] = [script, count]
  }
  return best
}

export function normalizeDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 0xf))
}
