/**
 * A local stand-in for the partner backend, for tests only. It serves the server build and the
 * contract routes over real HTTP with its own session cookie, on 127.0.0.1, with made-up data.
 * The rules come from the simulator. Nothing here sends a message or reaches the internet.
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PartnerError,
  type ErrorCode,
  type ListQuery,
  OFFER_SEEN_PARAM,
  type PartnerRequest,
} from '../../shared/contracts/partner'
import type {
  Capability,
  DispatchAction,
  DispatchSnapshot,
} from '../../shared/contracts/partner/dispatch'
import { SimulatorGateway, type CustomerEvent } from '../../src/portals/partner/data/simulator/gateway'
import { AVAILABILITY, HOST_HEADERS } from './host'

const DIST = fileURLToPath(new URL('../../dist/partner-portal-server', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
const STATUS: Partial<Record<ErrorCode, number>> = {
  invalid: 422,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  expired: 410,
  rate_limited: 429,
}

type Client = SimulatorGateway['client']
const nobody = (): Client => ({ session: null, identity: null })

export async function localServer() {
  let ahead = 0
  const sim = new SimulatorGateway({ now: () => Date.now() + ahead })
  const clients = new Map<string, Client>()
  const links = new Map<string, { businessId: string; employeeId?: string }>()
  /**
   * Task distribution is not deployed, so it is off unless a test turns it on; then `capabilities`
   * names what this server claims to do, and null means everything the simulator does.
   */
  const distribution = { offered: false, capabilities: null as Capability[] | null }
  const named = async (answer: Promise<DispatchSnapshot | null>) => {
    const snapshot = await answer
    return snapshot && distribution.capabilities
      ? { ...snapshot, capabilities: distribution.capabilities }
      : snapshot
  }
  const codes: string[] = []
  /** Cuts offer commands: before they are applied, or after, so the answer is lost. */
  const faults = { cut: null as 'before' | 'after' | null }
  /** What the host would report about sending codes. */
  const mail = { ready: true }

  /** Runs one step as a given browser. The simulator only awaits resolved promises, so no overlap. */
  async function as<T>(client: Client, step: () => T | Promise<T>) {
    sim.client = client
    const result = await step()
    return { result, client: sim.client }
  }

  const cookie = (req: IncomingMessage) => /(?:^|; )sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
  const setCookie = (res: ServerResponse, sid: string) =>
    res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Lax; Path=/`)

  function send(res: ServerResponse, status: number, value?: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(value === undefined ? undefined : JSON.stringify(value))
  }

  function route(
    method: string,
    path: string,
    query: URLSearchParams,
    body: any,
    key: string,
    seen?: string,
  ): unknown {
    const [, id, commands] = /^\/requests\/([^/]+)(\/commands)?$/.exec(path) ?? []
    if (id && commands) return sim.command(decodeURIComponent(id), body, key, seen)
    if (id) return sim.get(decodeURIComponent(id))
    switch (`${method} ${path}`) {
      case 'GET /session':
        return sim.session()
      case 'POST /session/end':
        return sim.signOut()
      case 'GET /workspace':
        return sim.workspace()
      case 'POST /workspace/actions':
        return sim.act(body, key)
      case 'GET /dashboard':
        return sim.dashboard()
      case 'GET /requests':
        return sim.list({
          ...(Object.fromEntries(query) as unknown as ListQuery),
          limit: Number(query.get('limit')),
          offset: Number(query.get('offset')),
        })
      case 'GET /dispatch':
        return named(sim.dispatch.snapshot())
      case 'POST /dispatch/actions':
        return named(sim.dispatch.act(body, key))
      case 'POST /invites/open':
        return sim.openInvite(body.code)
      case 'POST /auth/email/start':
        return sim.emailStart(body.email).then((c) => (codes.push(sim.demoCode(c.challengeId)), c))
      case 'POST /auth/email/verify':
        return sim.emailVerify(body.challengeId, body.code)
      default:
        return null
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    let text = ''
    for await (const chunk of req) text += chunk

    const link = links.get(url.pathname)
    if (link) {
      links.delete(url.pathname) // one use, like a real sign-in link
      const sid = randomUUID()
      const signIn = () => sim.signIn(link.businessId, link.employeeId)
      clients.set(sid, (await as(nobody(), signIn)).client)
      setCookie(res, sid)
      res.writeHead(302, { Location: '/' })
      return res.end()
    }

    if (!url.pathname.startsWith('/partner/v1/')) {
      const file = resolve(DIST, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
      if (!file.startsWith(DIST + sep)) return send(res, 404)
      try {
        const content = await readFile(file)
        const type = TYPES[extname(file)] ?? 'application/octet-stream'
        res.writeHead(200, { ...HOST_HEADERS, 'Content-Type': type })
        return res.end(content)
      } catch {
        return send(res, 404)
      }
    }

    if (url.pathname === AVAILABILITY) return send(res, 200, { email: mail.ready })

    const method = req.method ?? 'GET'
    const origin = req.headers.origin
    if (method !== 'GET' && origin !== `http://${req.headers.host}`) return send(res, 403)
    const path = url.pathname.slice('/partner/v1'.length)
    if (!distribution.offered && /^\/(dispatch|team|devices)(\/|$)/.test(path))
      return send(res, 404, { error: 'no_route' })
    const cutting = faults.cut && path.endsWith('/commands') && /offer/.test(text)
    if (cutting && faults.cut === 'before') return res.socket?.destroy()

    const sid = cookie(req)
    const known = (sid && clients.get(sid)) || nobody()
    try {
      const { result, client } = await as(known, () =>
        route(
          method,
          path,
          url.searchParams,
          text ? JSON.parse(text) : undefined,
          String(req.headers['idempotency-key'] ?? ''),
          url.searchParams.get(OFFER_SEEN_PARAM) ?? undefined,
        ),
      )
      // A new session gets a new cookie.
      const signedIn = client.session !== known.session && path.startsWith('/auth/')
      const next = signedIn || !sid ? randomUUID() : sid
      clients.set(next, client)
      if (next !== sid) setCookie(res, next)
      if (cutting) return res.socket?.destroy()
      if (result === undefined) return send(res, 204)
      send(res, 200, result)
    } catch (error) {
      if (!(error instanceof PartnerError)) return send(res, 500)
      send(res, STATUS[error.code] ?? 500, { error: error.message })
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  /** The owner of a business, for steps the test takes on their behalf. */
  async function owner<T>(businessId: string, step: () => T | Promise<T>) {
    const signedIn = await as(nobody(), () => sim.signIn(businessId))
    return (await as(signedIn.client, step)).result
  }

  return {
    url,
    codes,
    faults,
    mail,
    distribution,
    /** The address a WhatsApp sign-in message would carry. Without an employee, the owner. */
    whatsappLink(businessId: string, employeeId?: string) {
      const path = `/__test/wa/${randomUUID()}`
      links.set(path, { businessId, employeeId })
      return url + path
    },
    request: (businessId: string, requestId: string): Promise<PartnerRequest> =>
      owner(businessId, () => sim.get(requestId)),
    workspace: (businessId: string) => owner(businessId, () => sim.workspace()),
    distribute: (action: DispatchAction) => owner('biz_a', () => sim.dispatch.act(action, randomUUID())),
    async makeAgent() {
      const { employees } = await owner('biz_a', () => sim.workspace())
      const manager = employees.find((e) => e.role === 'manager')!
      await owner('biz_a', () =>
        sim.act({ type: 'save_employee', employee: { ...manager, role: 'agent' } }, randomUUID()),
      )
      return manager.id
    },
    target: (code: string) => owner('biz_a', () => sim.openInvite(code)).then((t) => t.requestId),
    customer: (businessId: string, kind: CustomerEvent, requestId: string) =>
      owner(businessId, () => void sim.simulate(kind, requestId)),
    /** Every session ends, as if it had timed out. */
    endSessions: () => clients.clear(),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  }
}
export type LocalServer = Awaited<ReturnType<typeof localServer>>
