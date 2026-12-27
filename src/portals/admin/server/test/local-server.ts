/**
 * The real console build in front of the real server layer, on this machine only, with invented people and figures.
 * `/__test__/…` lets the browser tests expire a session or break a source. None of this is part of the layer.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import type { Role } from '../../../../../shared/contracts/admin/index.js'
import { createAdminHandler } from '../handler.js'
import { createMemoryStore } from '../memory-store.js'
import type { OverviewSources } from '../ports.js'
import { createNodeVerifier } from '../verifier.js'
import { fakeSources } from './fake-data.js'

const PORT = 4175
const ORIGIN = `http://127.0.0.1:${PORT}`
const ROOT = join(process.cwd(), 'dist-local')
const PASSWORD = 'fixture horse battery'
/** A test-only authenticator secret, the same for every invented account. */
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

const store = createMemoryStore()
const verifier = createNodeVerifier({ sealingKey: Buffer.alloc(32, 7) })
const ACCOUNTS: [string, Role][] = [
  ['owner', 'owner'], ['viewer', 'viewer'], ['finance', 'finance'], ['states', 'owner'], ['idle', 'viewer'], ['ended', 'viewer'], ['noboard', 'quality'], ['support', 'support'], ['periods', 'owner'], ['numbers', 'owner'], ['unlinked', 'owner'], ['lists', 'owner'], ['detail', 'owner'], ['sup', 'support'], ['off', 'owner'], ['broken', 'owner'], ['sparse', 'owner'],
]
const passwordHash = await verifier.hashPassword(PASSWORD)
const totpSealed = await verifier.seal(SECRET)
await store.transaction(async (tx) => {
  for (const [id, role] of ACCOUNTS)
    await tx.put('staff', id, { id, name: `موظف وهمي ${id}`, email: `${id}@example.test`, role, active: true, invited: false, lastLoginAt: 0, version: 1, passwordHash, totpSealed })
  await tx.put('roles', 'quality', { permissions: ['requests.view'] })
})

const good = fakeSources(Date.now)
const empty = fakeSources(Date.now, { empty: true })
const broken = async () => { throw new Error('fixture failure') }
const answer = <T>(rows: T[]) => async () => ({ rows, asOf: Date.now(), since: 0 })
/** Records with nothing but what a row cannot exist without, as a thin source would send them. */
const sparse: OverviewSources = {
  requests: answer([{ id: 'R-1', status: 'new' as const }, { id: 'R-2', status: 'stuck' as const }]),
  users: answer([{ id: 'U-1' }]),
  partners: answer([{ id: 'P-1', name: 'جهة وهمية' }]),
}
const many: OverviewSources = {
  requests: async () => ({
    rows: Array.from({ length: 60 }, (_, i) => ({ id: `R-${i + 100}`, status: 'new' as const, createdAt: Date.now() - i * 1_000 })),
    asOf: Date.now(), since: Date.now() - 86_400_000,
  }),
}
/** Read on every request, so a test can change one source at a time. */
let sources: OverviewSources = { ...good }
const handle = createAdminHandler({
  store, verifier, origin: ORIGIN, basis: 'demo', clientIp: () => '127.0.0.1',
  sources: new Proxy({} as OverviewSources, { get: (_, key) => sources[key as keyof OverviewSources] }),
})

async function control(path: string, body: Record<string, string>) {
  if (path === '/__test__/sources') {
    sources = { ...good }
    for (const [name, mode] of Object.entries(body) as [keyof OverviewSources, string][]) {
      if (mode === 'absent') delete sources[name]
      else sources[name] = ({ empty, sparse, many, broken: undefined }[mode as 'empty']?.[name] ?? broken) as never
    }
  }
  if (path === '/__test__/expire')
    await store.transaction(async (tx) => {
      for (const [key, session] of await tx.entries('sessions'))
        if (session.staffId === body.account)
          await tx.put('sessions', key, body.how === 'idle' ? { ...session, lastActiveAt: Date.now() - 31 * 60_000 } : { ...session, expiresAt: Date.now() - 1 })
    })
}

const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff' }

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', ORIGIN)
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  if (url.pathname.startsWith('/__test__/')) {
    await control(url.pathname, JSON.parse(Buffer.concat(chunks).toString() || '{}'))
    return void res.writeHead(204).end()
  }
  if (url.pathname.startsWith('/api/admin/')) {
    const headers = Object.entries(req.headers).filter((e): e is [string, string] => typeof e[1] === 'string')
    const reply = await handle(new Request(url, { method: req.method, headers, body: req.method === 'GET' ? undefined : Buffer.concat(chunks) }))
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    return void res.end(Buffer.from(await reply.arrayBuffer()))
  }
  const file = join(ROOT, normalize(url.pathname === '/' ? '/index.html' : url.pathname))
  try {
    if (!file.startsWith(ROOT)) throw new Error('outside')
    const content = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(content)
  } catch {
    res.writeHead(404).end()
  }
}).listen(PORT, '127.0.0.1')
