/**
 * Serves the server build and passes /partner/v1 to the real handler in server/partner, with a
 * memory store, a stand-in for the WhatsApp record and a mailer that only remembers. 127.0.0.1 only; nothing is sent anywhere.
 */
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fakeServer } from '../../server/partner/testing'

const DIST = fileURLToPath(new URL('../../dist/partner-portal-server', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
}

export async function apiServer() {
  let fake!: ReturnType<typeof fakeServer>
  /** Status of every write that reached the handler. */
  const writes: { path: string; status: number }[] = []

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    if (url.pathname === '/partner/v1/availability') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ email: true }))
    }
    if (!url.pathname.startsWith('/partner/v1/')) {
      const file = resolve(DIST, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
      const content = file.startsWith(DIST + sep) ? await readFile(file).catch(() => null) : null
      res.writeHead(content ? 200 : 404, { 'Content-Type': TYPES[extname(file)] ?? 'text/plain' })
      return res.end(content ?? undefined)
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers))
      if (value !== undefined) headers.set(name, String(value))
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
  fake = fakeServer(url)

  return {
    url,
    writes,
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
