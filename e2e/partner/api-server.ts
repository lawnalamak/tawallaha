/**
 * Serves the server build and passes /partner/v1 to the real handler in server/partner, with a
 * memory store, a stand-in for the WhatsApp record and a mailer that only remembers. 127.0.0.1 only; nothing is sent anywhere.
 */
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { phoneStandIn } from '../../server/partner/phone-standin.testing'
import { switchboardSource } from '../../server/partner/switchboard'
import { switchboardStandIn } from '../../server/partner/switchboard-standin.testing'
import { fakeServer } from '../../server/partner/testing'
import { AVAILABILITY, HOST_HEADERS, HOST_PASSES } from './host'

const DIST = fileURLToPath(new URL('../../dist/partner-portal-server', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
}

/**
 * `connected` gives the server a stand-in switchboard, and `phone` a stand-in for the WhatsApp
 * side of signing in by phone; `codes` adds the code it would send. Without them it has neither.
 */
export async function apiServer({ connected = false, phone = false, codes = false } = {}) {
  const board = switchboardStandIn()
  let fake!: ReturnType<typeof fakeServer>
  const wa = phoneStandIn(() => fake.now(), { codes })
  /** Status of every write that reached the handler. */
  const writes: { path: string; status: number }[] = []

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    if (url.pathname === AVAILABILITY) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ email: true }))
    }
    if (!url.pathname.startsWith('/partner/v1/')) {
      const file = resolve(DIST, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
      const content = file.startsWith(DIST + sep) ? await readFile(file).catch(() => null) : null
      const type = TYPES[extname(file)] ?? 'text/plain'
      res.writeHead(content ? 200 : 404, { ...HOST_HEADERS, 'Content-Type': type })
      return res.end(content ?? undefined)
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers))
      if (value !== undefined && HOST_PASSES.includes(name)) headers.set(name, String(value))
    const response = await fake.api.handle(
      new Request(url, {
        method: req.method,
        headers,
        body: req.method === 'GET' ? undefined : Buffer.concat(chunks),
      }),
    )
    if (req.method !== 'GET') writes.push({ path: url.pathname, status: response.status })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  fake = fakeServer(url, {
    switchboard: connected ? switchboardSource(board) : undefined,
    phone: phone ? { proofs: wa, home: '/' } : undefined,
  })

  return {
    url,
    writes,
    board,
    wa,
    ...fake,
    offers: (requestId: string) =>
      fake.registry.records.find((r) => r.view.id === requestId)!.view.offers.length,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}
export type ApiServer = Awaited<ReturnType<typeof apiServer>>
