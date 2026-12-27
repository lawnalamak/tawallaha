/**
 * The reader Worker of the partner directory, deployed from ../wrangler.admin-read.jsonc. It is apart from the
 * console's Worker on purpose: its binding reaches every chat object of the WhatsApp Worker, so it is held by code
 * that answers one question, and by nothing that faces the internet.
 */
import { WorkerEntrypoint } from 'cloudflare:workers'
import { directoryReader, type ReadDirectory } from './directory-read.js'

interface Env {
  /** `PilotChat` of the WhatsApp Worker, bound across scripts. */
  CHATS: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
  WABA_ID: string
  PHONE_ID: string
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

export class AdminRead extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    return reader.fetch(request, this.env)
  }
}

export default { fetch: () => new Response(null, { status: 404 }) }
