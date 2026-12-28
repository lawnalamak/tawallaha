/**
 * The console's private reader Worker, deployed from ../wrangler.admin-read.jsonc. It is apart from the console's
 * Worker on purpose: its binding reaches every chat object of the WhatsApp Worker, so it is held by code that asks
 * one question of one of them, and by nothing that faces the internet.
 *
 * It also holds the summary index of requests and people (record-index.ts). `AdminRead` only reads, `AdminEvents`
 * only takes a producer's events, and neither has an address.
 */
import { WorkerEntrypoint } from 'cloudflare:workers'
import { DOOR_SOURCE, PRODUCER_SOURCE } from '../../../../shared/contracts/admin/index.js'
import { directoryReader, type ReadDirectory } from './directory-read.js'
import { indexInUse, indexNamed, recordIndex, type IndexStorage } from './record-index.js'

interface Fetcher {
  fetch(request: Request): Promise<Response>
}
interface Namespace {
  idFromName(name: string): unknown
  get(id: unknown): Fetcher
}
interface Env {
  /** `PilotChat` of the WhatsApp Worker, bound across scripts. */
  CHATS: Namespace
  /** `AdminIndex` below. */
  ADMIN_INDEX: Namespace
  WABA_ID: string
  PHONE_ID: string
  /** `strict`: take events only from a producer that says who it is, as its binding declares (SOURCE_BINDING.md). */
  ADMIN_SOURCE_CHECK?: string
  /** The name the event source must be bound under (`props.source`), said here and not by the source. */
  ADMIN_SOURCE_NAME?: string
  /** Only to recover from a wrong source: a second index beside the first (SOURCE_BINDING.md). Unset, the first. */
  ADMIN_INDEX_NAME?: string
}

/** As `directoryId` and `registry` in server/wa/network.ts, for the one object that holds the directory. */
const read: ReadDirectory<Env> = async (env, command) => {
  if (!env.WABA_ID || !env.PHONE_ID) throw new Error('not configured')
  const directory = env.CHATS.get(env.CHATS.idFromName(`network/v1/${env.WABA_ID}/${env.PHONE_ID}`))
  const response = await directory.fetch(
    new Request('https://chat.internal/directory', { method: 'POST', body: JSON.stringify(command) }),
  )
  // The WhatsApp side answers 404 while its partner network is off.
  if (!response.ok) throw new Error('directory refused')
  return response.json()
}

const reader = directoryReader(read)

/** One object holds a whole index, so a list is one consistent reading. */
export class AdminIndex {
  private readonly index: ReturnType<typeof recordIndex>
  constructor(state: { storage: IndexStorage }, env: Pick<Env, 'ADMIN_SOURCE_CHECK' | 'ADMIN_SOURCE_NAME' | 'ADMIN_INDEX_NAME'>) {
    // A word that is not understood must not loosen the check.
    const check = env.ADMIN_SOURCE_CHECK
    const strict = check !== undefined && check !== 'optional'
    // Every call goes to the index the settings name, so the one that is running is that one.
    const separate = env.ADMIN_INDEX_NAME !== undefined
    this.index = recordIndex(state.storage, Date.now, { strict, expected: env.ADMIN_SOURCE_NAME, separate })
  }
  fetch(request: Request) {
    return new URL(request.url).pathname === EVENTS ? this.index.events(request) : this.index.read(request)
  }
}

const EVENTS = '/v1/events'
/** The questions a reader may ask the index, each a POST whose body is the question. */
const QUESTIONS = /^\/v1\/(requests|users)\/(query|figures)$/

const none = () => new Response(null, { status: 404 })

async function indexed(env: Env, request: Request) {
  // A name that is not understood reaches no index: falling back to the first would be a switch nobody asked for.
  const name = indexNamed(env.ADMIN_INDEX_NAME)
  if (name === undefined) return new Response(null, { status: 503 })
  try {
    return await env.ADMIN_INDEX.get(env.ADMIN_INDEX.idFromName(name)).fetch(request)
  } catch {
    return new Response(null, { status: 503 })
  }
}

export class AdminRead extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    // Answered from the settings alone, so it holds for an index nothing has reached yet.
    if (request.method === 'GET' && new URL(request.url).pathname === '/v1/index') {
      const answer = indexInUse(this.env.ADMIN_INDEX_NAME)
      return answer ? Response.json(answer) : new Response(null, { status: 503 })
    }
    // Only a question goes on to the index, never the events' path, so this door cannot write to it.
    if (request.method === 'POST' && QUESTIONS.test(new URL(request.url).pathname)) return indexed(this.env, request)
    return reader.fetch(request, this.env)
  }
}

export class AdminEvents extends WorkerEntrypoint<Env> {
  async fetch(request: Request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== EVENTS) return none()
    // Who is sending is what their binding was deployed with, never what the request says of itself.
    const headers = new Headers({ 'content-type': 'application/json' })
    const { source, producer } = (this.ctx.props ?? {}) as { source?: unknown; producer?: unknown }
    if (typeof source === 'string' && DOOR_SOURCE.test(source)) headers.set('x-admin-source', source)
    // Declared but not in the agreed form is passed as such, so that it refuses and is not read as undeclared.
    if (producer !== undefined)
      headers.set('x-admin-producer', typeof producer === 'string' && PRODUCER_SOURCE.test(producer) ? producer : '!')
    return indexed(this.env, new Request(request.url, { method: 'POST', headers, body: request.body }))
  }
}

export default { fetch: none }
