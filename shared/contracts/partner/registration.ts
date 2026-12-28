/**
 * Mirrors the checks of the existing WhatsApp verification endpoint (server/wa/accounts.ts
 * `start` and server/wa/network.ts `validPartner`) so a form that passes here is accepted there.
 * src/portals/partner/tests/registration.test.ts checks the parity against the server code.
 */
export const REGISTRATION_PATH = '/partners/access'
/** Tawallaha's own WhatsApp number: never a partner's, and the only one its codes come from. */
export const RESERVED_NUMBER = '966530999475'
export const TAWALLAHA_NUMBER = RESERVED_NUMBER

export const toLatinDigits = (value: string) =>
  value.replace(/[٠-٩۰-۹]/gu, (c) => String(c.charCodeAt(0) % 16))

export function normalizePhone(raw: string): string | null {
  const phone = toLatinDigits(raw)
    .replace(/[ ()-]/g, '')
    .replace(/^\+|^00/, '')
    .replace(/^05(\d{8})$/, '9665$1')
  return /^[1-9]\d{7,14}$/.test(phone) && phone !== RESERVED_NUMBER ? phone : null
}

export function validEmail(raw: string) {
  const email = raw.trim().toLowerCase()
  return email.length <= 120 && /^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)
}

/** The legacy profile accepts letters and spaces only, with a word limit per field. */
export function validShortField(raw: string, maxWords: number) {
  const value = raw.trim().replace(/ +/g, ' ')
  return (
    /^[\p{L}\p{M} ]{2,32}$/u.test(value) && /\p{L}/u.test(value) && value.split(' ').length <= maxWords
  )
}
export const NAME_WORDS = 32
export const CITY_WORDS = 3
export const SERVICE_WORDS = 4
