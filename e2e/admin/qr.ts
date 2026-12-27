// @ts-nocheck: the repository root type-checks e2e/ even when this package is not installed; Playwright runs these as they are.
import { createHmac } from 'node:crypto'
import type { Page } from './deps'
import { jsQR, PNG } from './deps'

/** Reads the QR code off a screenshot, with a decoder unrelated to the library that drew it. */
export async function scan(page: Page): Promise<string> {
  const png = PNG.sync.read(await page.getByTestId('qr').screenshot())
  const found = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)
  if (!found) throw new Error('the QR code on screen cannot be read')
  return found.data
}

export function account(uri: string) {
  const url = new URL(uri)
  return { type: `${url.protocol}//${url.host}`, label: decodeURIComponent(url.pathname.slice(1)), ...Object.fromEntries(url.searchParams) } as Record<string, string>
}

/** What an authenticator app would show for this key now. */
export function appCode(secret: string, now = Date.now()) {
  let bits = ''
  for (const char of secret) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  return String((mac.readUInt32BE(mac[19]! & 0xf) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Everything the page keeps outside its own memory, as one string. */
export async function persisted(page: Page) {
  const inPage = await page.evaluate(async () => JSON.stringify([
    { ...localStorage }, { ...sessionStorage }, document.cookie, history.state, location.href,
    (await indexedDB.databases()).map((d) => d.name), await caches.keys(), (await navigator.serviceWorker.getRegistrations()).length,
  ]))
  return inPage + JSON.stringify(await page.context().cookies())
}
