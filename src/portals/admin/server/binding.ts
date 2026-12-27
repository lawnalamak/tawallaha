/**
 * The admin side of docs/portals/admin/READ_BINDING.md over a private service binding.
 *
 * Read only, on fixed paths, carrying nothing of the person who asked. Requests and people are asked for one page,
 * or for the overview's numbers, by a POST whose body is the question; the rest are bare GETs. This file only checks
 * that the answer is a JSON document of a bearable size; records.ts and snapshot.ts check what is in it.
 */
import { ApiError } from '../../../../shared/contracts/admin/index.js'
import type { PagedSource, Sources } from './ports.js'

export const SERVED = ['requests', 'users', 'partners', 'requestDetail'] as const
/** The binding decides which Worker answers; the host name is never resolved. */
const BASE = 'https://admin-read/v1/'
/** The source shares its memory with sign-in, so an answer may not grow without end. */
const MAX_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 5_000

export interface ReadBinding {
  fetch(request: Request): Promise<Response>
}

async function bounded(response: Response, maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('read source answer too large')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  chunks.reduce((at, chunk) => (all.set(chunk, at), at + chunk.byteLength), 0)
  return new TextDecoder('utf-8', { fatal: true }).decode(all)
}

/**
 * The sources this deployment has: those named in `served` (comma separated), and none without a binding.
 * A source that is not named stays `not_connected`, as does a named one that answers 501; one that is named and
 * cannot answer is `unavailable`.
 */
export function bindingSources(
  binding: ReadBinding | undefined, served = '', { maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS } = {},
): Sources {
  if (!binding) return {}
  async function get<T>(path: string, question?: object): Promise<T> {
    const response = await binding!.fetch(new Request(BASE + path, {
      ...(question && { method: 'POST', body: JSON.stringify(question) }),
      headers: { accept: 'application/json', ...(question && { 'content-type': 'application/json' }) },
      redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    }))
    // The reader answers this while nothing has ever fed what was asked for.
    if (response.status === 501) {
      await response.body?.cancel()
      throw new ApiError('not_connected')
    }
    if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/json')) {
      await response.body?.cancel()
      throw new Error('read source refused')
    }
    return JSON.parse(await bounded(response, maxBytes)) as T
  }
  const names = served.split(',').map((name) => name.trim())
  const paged = <T>(resource: string): PagedSource<T> => ({
    page: (ask) => get(`${resource}/query`, ask),
    figures: (windows) => get(`${resource}/figures`, windows),
  })
  const all: Required<Pick<Sources, (typeof SERVED)[number]>> = {
    requests: paged('requests'),
    users: paged('users'),
    partners: () => get('partners'),
    requestDetail: (id) => get(`requests/${encodeURIComponent(id)}`),
  }
  const sources = Object.fromEntries(SERVED.filter((name) => names.includes(name)).map((name) => [name, all[name]])) as Sources
  // Which index the records come from is asked only where records do.
  if (sources.requests || sources.users) sources.index = () => get('index')
  return sources
}
