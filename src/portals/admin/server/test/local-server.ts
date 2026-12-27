/**
 * A test harness, not an entry: the product's one entry is ../host.ts. This serves the real console build in front of
 * the real server layer, on this machine only, with invented people and figures. Static files go through host.ts
 * itself, so its redirect, file allowlist and content policy are what the browser tests run under.
 * `/__test__/…` lets the browser tests expire a session or break a source. None of this is part of the layer.
 *
 * A second port holds an empty store, for the first owner's activation.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import type { Role } from '../../../../../shared/contracts/admin/index.js'
import { createAdminHandler } from '../handler.js'
import host from '../host.js'
import { createOwnerInvite } from '../invites.js'
import { ApiError } from '../../../../../shared/contracts/admin/index.js'
import { createMemoryStore } from '../memory-store.js'
import type { AdminServerOptions, OverviewSources } from '../ports.js'
import { createNodeVerifier } from '../verifier.js'
import { fakeSources } from './fake-data.js'

const PORT = 4175
const ORIGIN = `http://127.0.0.1:${PORT}`
const FIRST_RUN_PORT = 4176
const FIRST_RUN = `http://127.0.0.1:${FIRST_RUN_PORT}`
const ROOT = join(process.cwd(), 'dist-local')
const PASSWORD = 'fixture horse battery'
/** A test-only authenticator secret, the same for every invented account. */
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

const store = createMemoryStore()
const verifier = createNodeVerifier({ sealingKey: Buffer.alloc(32, 7) })
const ACCOUNTS: [string, Role][] = [
  ['owner', 'owner'], ['viewer', 'viewer'], ['finance', 'finance'], ['states', 'owner'], ['idle', 'viewer'], ['ended', 'viewer'], ['noboard', 'quality'], ['support', 'support'], ['periods', 'owner'], ['numbers', 'owner'], ['unlinked', 'owner'], ['lists', 'owner'], ['detail', 'owner'], ['sup', 'support'], ['off', 'owner'], ['broken', 'owner'], ['sparse', 'owner'], ['watch', 'owner'], ['deep', 'owner'], ['leave', 'owner'], ['part', 'owner'], ['silent', 'owner'],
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
/** A source nothing has fed yet, as the summary index is before its producer starts. */
const silent = async () => { throw new ApiError('not_connected') }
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
/** A source that can read only some of its records, as the partner directory does. */
const partial: OverviewSources = { partners: async () => ({ ...(await good.partners!()), partial: true }) }
/** Read on every request, so a test can change one source at a time. */
let sources: OverviewSources = { ...good }
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff' }

/** What the host's static files do: `/admin/` is the built page, the rest of the build is beside it. */
async function asset(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.slice('/admin'.length)
  const file = join(ROOT, normalize(path === '/' ? '/index.html' : path))
  try {
    if (!file.startsWith(ROOT)) throw new Error('outside')
    return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } })
  } catch {
    return new Response('not found', { status: 404 })
  }
}

const PRODUCT = 'https://tawallaha.com'
/** The API on this machine's origin; everything else is what host.ts answers for the same path. */
function mount(options: AdminServerOptions) {
  const api = createAdminHandler(options)
  return async (request: Request) => {
    const { pathname, search } = new URL(request.url)
    if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) return api(request)
    const reply = await host.fetch(new Request(PRODUCT + pathname + search, { method: request.method }), {
      ASSETS: { fetch: asset },
    } as unknown as Parameters<typeof host.fetch>[1])
    const location = reply.headers.get('location')
    if (!location) return reply
    return new Response(null, { status: reply.status, headers: { location: location.replace(PRODUCT, options.origin) } })
  }
}

const common = { verifier, basis: 'demo' as const, clientIp: () => '127.0.0.1' }
const populated = mount({
  ...common, store, origin: ORIGIN,
  sources: new Proxy({} as OverviewSources, { get: (_, key) => sources[key as keyof OverviewSources] }),
})
/** Invitations of the empty deployment end up here instead of in anyone's mail. */
let lastLink = ''
const firstRun = { ...common, store: createMemoryStore(), origin: FIRST_RUN, invites: { send: async ({ link }: { link: string }) => void (lastLink = link) } }
const firstSite = mount(firstRun)

async function control(path: string, body: Record<string, string>) {
  if (path === '/__test__/sources') {
    sources = { ...good }
    for (const [name, mode] of Object.entries(body) as [keyof OverviewSources, string][]) {
      if (mode === 'absent') delete sources[name]
      else sources[name] = (mode === 'silent' ? silent : ({ empty, sparse, many, partial, broken: undefined }[mode as 'empty']?.[name] ?? broken)) as never
    }
  }
  if (path === '/__test__/expire')
    await store.transaction(async (tx) => {
      for (const [key, session] of await tx.entries('sessions'))
        if (session.staffId === body.account)
          await tx.put('sessions', key, body.how === 'idle' ? { ...session, lastActiveAt: Date.now() - 31 * 60_000 } : { ...session, expiresAt: Date.now() - 1 })
    })
}

function serve(port: number, origin: string, site: (request: Request) => Promise<Response>) {
  createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    if (url.pathname === '/__test__/owner-invite' && origin === FIRST_RUN) {
      await createOwnerInvite(firstRun, JSON.parse(Buffer.concat(chunks).toString()))
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ link: lastLink }))
    }
    if (url.pathname.startsWith('/__test__/')) {
      await control(url.pathname, JSON.parse(Buffer.concat(chunks).toString() || '{}'))
      return void res.writeHead(204).end()
    }
    const headers = Object.entries(req.headers).filter((e): e is [string, string] => typeof e[1] === 'string')
    const reply = await site(new Request(url, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks) }))
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    res.end(Buffer.from(await reply.arrayBuffer()))
  }).listen(port, '127.0.0.1')
}

// The empty one first: the test runner waits for the other.
serve(FIRST_RUN_PORT, FIRST_RUN, firstSite)
serve(PORT, ORIGIN, populated)
