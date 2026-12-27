/**
 * The five languages of the individuals app and of the WhatsApp Worker, under the codes both use and the names the
 * app shows. A record keeps whatever it was stored with: a code, a tag such as `bn-Latn` or `ar-SA`, or in an older
 * record the name itself. Matching reads it; nothing rewrites it.
 */
export const LANGUAGES = { ar: 'العربية', en: 'English', ur: 'اردو', hi: 'हिन्दी', bn: 'বাংলা' } as const
export type LanguageCode = keyof typeof LANGUAGES

const isCode = (value: string): value is LanguageCode => Object.hasOwn(LANGUAGES, value)
const named = (value: string) => (Object.keys(LANGUAGES) as LanguageCode[]).find((code) => LANGUAGES[code] === value)

/** Which of the five a stored value is, or nothing. */
export function languageOf(stored: unknown): LanguageCode | undefined {
  if (typeof stored !== 'string') return
  const base = stored.split('-')[0]!
  return named(stored) ?? (isCode(base) ? base : undefined)
}

/** `wanted` is one of the five (or its name), and then every form of it matches; anything else matches only itself. */
export function matchesLanguage(stored: unknown, wanted: string): boolean {
  const code = isCode(wanted) ? wanted : named(wanted)
  return code ? languageOf(stored) === code : stored === wanted
}

/** How a screen names it. Latin letters are said, being a different thing to read; an unknown value is left as it is. */
export function languageLabel(stored: string): string {
  const code = languageOf(stored)
  if (!code) return stored
  return /-latn\b/i.test(stored) ? `${LANGUAGES[code]} (Latn)` : LANGUAGES[code]
}
