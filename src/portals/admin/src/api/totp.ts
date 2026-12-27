/** RFC 6238 for the demo backend only; a real server uses a maintained library. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const PERIOD_MS = 30_000

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) out += ALPHABET[(value >>> (bits -= 5)) & 31]
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out
}

export function base32Decode(text: string): Uint8Array<ArrayBuffer> {
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of text) {
    const index = ALPHABET.indexOf(char)
    if (index < 0) throw new Error('not base32')
    value = ((value << 5) | index) & 0xffff
    bits += 5
    if (bits >= 8) out.push((value >>> (bits -= 8)) & 0xff)
  }
  return new Uint8Array(out)
}

export async function totp(secret: string, time: number): Promise<string> {
  const counter = new ArrayBuffer(8)
  new DataView(counter).setBigUint64(0, BigInt(Math.floor(time / PERIOD_MS)))
  const key = await crypto.subtle.importKey('raw', base32Decode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, counter))
  const number = mac.getUint32(mac.getUint8(19) & 0xf) & 0x7fffffff
  return String(number % 1_000_000).padStart(6, '0')
}

/** Accepts the previous, current and next period, for clock drift. */
export async function totpMatches(secret: string, code: string, time: number): Promise<boolean> {
  // Web Crypto is missing on pages served without TLS from another machine.
  if (!globalThis.crypto?.subtle) return false
  for (const drift of [0, -1, 1]) if ((await totp(secret, time + drift * PERIOD_MS)) === code) return true
  return false
}
