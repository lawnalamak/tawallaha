// This transport is limited to the phone-proof operations. No general proxy.
export const phoneOrigin = 'https://tawallaha-wa-pilot.lawnalamak.workers.dev'
export const phonePrefix = '/bridge/partner/phone/'
export const phoneOperation = /^(?:start|claim|code\/send|code\/verify|code\/status|ready)$/
const encoder = new TextEncoder()
const bytes = (value: string) => encoder.encode(value)
export const validKey = (value?: string): value is string => /^[a-f0-9]{64}$/.test(value ?? '')
export const payload = (operation: string, at: string, nonce: string, body: string) =>
  ['tawallaha-partner-phone-v1', operation, at, nonce, body].join('\n')

async function key(secret: string) {
  if (!validKey(secret)) throw Error('phone signing is not configured')
  return crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
export async function signature(secret: string, content: string) {
  const mac = await crypto.subtle.sign('HMAC', await key(secret), bytes(content))
  return [...new Uint8Array(mac)].map(n => n.toString(16).padStart(2, '0')).join('')
}
export async function authentic(secret: string, content: string, mac: string) {
  if (!validKey(mac)) return false
  const data = Uint8Array.from(mac.match(/../g)!, value => Number.parseInt(value, 16))
  return crypto.subtle.verify('HMAC', await key(secret), data, bytes(content))
}
