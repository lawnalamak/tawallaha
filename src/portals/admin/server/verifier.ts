/**
 * Default verification provider on Node built-ins: scrypt for passwords, RFC 6238 SHA1 for authenticator codes,
 * AES-256-GCM for stored secrets. Replace it to use a managed provider; the key comes from the host.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { VerificationProvider } from './ports.js'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const PERIOD_MS = 30_000
const R = 8
const P = 3
/** A floor only. Bind a breached-password list in production. */
const COMMON = new Set(['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'admin', 'administrator', 'welcome', 'letmein', 'iloveyou', 'tawallaha', 'تولاها'])

function base32Encode(bytes: Uint8Array): string {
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

function base32Decode(text: string): Buffer {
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
  return Buffer.from(out)
}

function codeAt(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', key).update(counter).digest()
  const number = mac.readUInt32BE(mac[19]! & 0xf) & 0x7fffffff
  return String(number % 1_000_000).padStart(6, '0')
}

function derive(password: string, salt: Buffer, cost: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N: cost, r, p, maxmem: 256 * cost * r }, (error, key) => (error ? reject(error) : resolve(key))))
}

export function createNodeVerifier({ sealingKey, scryptCost = 2 ** 15 }: { sealingKey: Uint8Array; scryptCost?: number }): VerificationProvider {
  if (sealingKey.byteLength !== 32) throw new Error('sealingKey must be 32 bytes')
  const decoy = randomBytes(16)

  return {
    async hashPassword(password) {
      const salt = randomBytes(16)
      const key = await derive(password, salt, scryptCost, R, P)
      return `scrypt$${scryptCost}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
    },

    async verifyPassword(password, stored) {
      const [scheme, cost, r, p, salt, hash] = stored?.split('$') ?? []
      if (scheme !== 'scrypt' || !hash) {
        await derive(password, decoy, scryptCost, R, P)
        return false
      }
      const key = await derive(password, Buffer.from(salt!, 'base64'), Number(cost), Number(r), Number(p))
      const expected = Buffer.from(hash, 'base64')
      return expected.length === key.length && timingSafeEqual(expected, key)
    },

    async isWeakPassword(password) {
      const lower = password.normalize('NFKC').toLowerCase()
      const core = lower.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
      return new Set(lower).size < 5 || /^\d+$/.test(lower) || COMMON.has(core) || COMMON.has(lower)
    },

    newTotpSecret: () => base32Encode(randomBytes(20)),

    async matchTotp(secret, code, now) {
      if (!/^\d{6}$/.test(code)) return undefined
      const key = base32Decode(secret)
      const step = Math.floor(now / PERIOD_MS)
      for (const candidate of [step, step - 1, step + 1])
        if (candidate >= 0 && timingSafeEqual(Buffer.from(codeAt(key, candidate)), Buffer.from(code))) return candidate
      return undefined
    },

    async seal(secret) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', sealingKey, iv)
      const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
    },

    async open(sealed) {
      const bytes = Buffer.from(sealed, 'base64')
      const decipher = createDecipheriv('aes-256-gcm', sealingKey, bytes.subarray(0, 12), { authTagLength: 16 })
      decipher.setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
    },
  }
}
