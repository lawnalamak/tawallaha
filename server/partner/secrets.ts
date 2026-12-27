/** Random values and hashes, with Web Crypto only so the same code runs in a Worker. */
const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')

export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)))

/** Six digits, with the tail of the 32-bit range rejected so none is likelier than another. */
export function randomCode() {
  const limit = 2 ** 32 - (2 ** 32 % 1_000_000)
  const value = new Uint32Array(1)
  do crypto.getRandomValues(value)
  while (value[0] >= limit)
  return String(value[0] % 1_000_000).padStart(6, '0')
}

const bytes = (text: string) => new TextEncoder().encode(text)

export const sha256 = async (text: string) => hex(await crypto.subtle.digest('SHA-256', bytes(text)))

/** A code has only a million values, so its hash is keyed with a secret the store never holds. */
export async function hmac(secret: string, text: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, bytes(text)))
}

export function sameText(a: string, b: string) {
  let differ = a.length ^ b.length
  for (let i = 0; i < a.length; i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length)
  return differ === 0
}
