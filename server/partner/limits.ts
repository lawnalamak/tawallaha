/**
 * How many codes one source may ask for and try in an hour. A source is kept only as a keyed hash:
 * the address itself is never stored.
 */
import { ApiError } from './errors'
import { SEND_WINDOW_MS } from './expiry'
import { hmac } from './secrets'
import type { Tx } from './store'

/** The same numbers the Individuals app uses. */
export const SOURCE_LIMITS = { sends: 20, tries: 60 }
export type SourceAction = keyof typeof SOURCE_LIMITS

/** Cloudflare writes this from the connection it accepted, over whatever the caller sent. */
export const connectingIp = (request: Request) => request.headers.get('CF-Connecting-IP')

/** One subscriber usually holds a whole IPv6 /64, so its addresses count as one source. */
export function sourceNetwork(address: string) {
  const text = address.trim().toLowerCase()
  if (!text.includes(':')) return text
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (mapped) return mapped[1]
  const [head, tail] = text.split('::')
  const groups = head ? head.split(':') : []
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : []
    while (groups.length + rest.length < 8) groups.push('0')
    groups.push(...rest)
  }
  const network = groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16))
  return network.join(':') + '::/64'
}

/** Requests with no address all share one key, so leaving it out never lifts the limit. */
export const sourceKey = (secret: string, address: string | null) =>
  hmac(secret, 'source:' + sourceNetwork(address ?? ''))

/**
 * Counts one action for a source inside the caller's transaction, so parallel requests cannot pass
 * the limit together. Past it, this throws and the transaction keeps nothing.
 */
export async function countSource(tx: Tx, action: SourceAction, source: string, now: number) {
  const key = `${action}:${source}`
  const recent = (await tx.sourceHits(key)).filter((at) => at > now - SEND_WINDOW_MS)
  if (recent.length >= SOURCE_LIMITS[action]) throw new ApiError(429, 'rate_limited')
  await tx.putSourceHits(key, [...recent, now])
}
