import {
  linkStartSchema,
  linkStatusSchema,
  snapshotSchema,
  type Command,
} from '../../../../shared/contracts/personal'
import { GatewayError, type Gateway } from './gateway'
import { idb } from './idb'

/**
 * الربط الحقيقي. لم يُنفَّذ في الخادم بعد؛ المسارات موصوفة في
 * docs/portals/personal/API_REQUIREMENTS.md
 */
export function httpGateway(base: string, fetcher: typeof fetch = fetch): Gateway {
  const root = base.replace(/\/$/, '')
  async function call(path: string, init?: RequestInit) {
    let response: Response
    try {
      response = await fetcher(root + path, {
        credentials: 'include',
        signal: AbortSignal.timeout(20_000),
        ...init,
        headers: {
          // ترويسة مخصصة تمنع إرسال الأوامر من نموذج في موقع آخر (CSRF).
          'x-tawallaha-client': 'personal',
          ...(typeof init?.body === 'string' ? { 'content-type': 'application/json' } : {}),
        },
      })
    } catch {
      throw new GatewayError('network', 'network')
    }
    if (response.status === 401) throw new GatewayError('unauthorized', 'auth')
    if (response.status === 408 || response.status === 429 || response.status >= 500)
      throw new GatewayError('server ' + response.status, 'network')
    if (!response.ok) throw new GatewayError('rejected ' + response.status, 'rejected')
    return response.status === 204 ? null : response.json()
  }
  function parse<T>(schema: { safeParse(v: unknown): { success: boolean; data?: T } }, value: unknown) {
    const result = schema.safeParse(value)
    if (!result.success) throw new GatewayError('invalid response', 'rejected')
    return result.data as T
  }
  /** يرفع المرفقات المحلية أولًا ثم يضع رابط الخادم مكانها. */
  async function upload(command: Command): Promise<Command> {
    if (command.type !== 'message.send') return command
    const attachments = []
    for (const item of command.attachments) {
      const blob = item.url ? undefined : await idb.get<Blob>('blob:' + item.id)
      if (!blob) {
        attachments.push(item)
        continue
      }
      const form = new FormData()
      form.set('id', item.id)
      form.set('file', blob, item.name)
      const stored = await call('/attachments', { method: 'POST', body: form })
      attachments.push({ ...item, url: String(stored.url) })
    }
    return { ...command, attachments }
  }
  return {
    mode: 'server',
    load: async () => parse(snapshotSchema, await call('/snapshot')),
    async send(command) {
      const body = JSON.stringify(await upload(command))
      return parse(snapshotSchema, await call('/commands', { method: 'POST', body }))
    },
    startLink: async (phone) =>
      parse(linkStartSchema, await call('/link', { method: 'POST', body: JSON.stringify({ phone }) })),
    linkStatus: async (linkId) =>
      parse(linkStatusSchema, await call('/link/' + encodeURIComponent(linkId))),
    unlink: async () => void (await call('/session', { method: 'DELETE' })),
    deleteAccount: async () => void (await call('/account', { method: 'DELETE' })),
  }
}
