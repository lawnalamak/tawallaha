/**
 * Identity never leaves this server whole. Names and phones are cut to a hint; free text loses links, addresses,
 * tokens and long numbers. This is a second line of defence: it cannot recognise a person's name inside a sentence,
 * or a number written out in words, so a source must only hand over wording the customer approved for sharing.
 */
const HIDDEN = '•••'
const digits = '[0-9٠-٩۰-۹]'
/** Seven or more digits, however they are spaced or punctuated. */
const NUMBER = new RegExp(`\\+?\\(?${digits}(?:[\\s().\\-\\u2010-\\u2015\\u00a0\\u200e\\u200f]*${digits}){6,}`, 'g')
/** A date is kept: it is not somebody's number. */
const DATE = /\b(20\d\d-\d\d-\d\d)\b/

export function scrub(text: string): string {
  return text
    .replace(/(?:https?:\/\/|www\.)\S+/gi, HIDDEN)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, HIDDEN)
    .replace(/[A-Za-z0-9_-]{24,}/g, HIDDEN)
    .split(DATE)
    .map((part, i) => (i % 2 ? part : part.replace(NUMBER, HIDDEN)))
    .join('')
}

export const maskName = (name: string) => `${[...name.trim()][0] ?? ''}${HIDDEN}`
export const maskPhone = (phone: string) => `${HIDDEN}${phone.replace(/\D/g, '').slice(-2)}`

/**
 * An id is published as it is, so it must not be or carry a phone number, a chat name or a link token.
 * Sources derive one: a short prefix and a one-way hash in base64url.
 */
export const opaque = (id: string) => /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) && !/\d{8}|[0-9a-f]{32}/i.test(id)
