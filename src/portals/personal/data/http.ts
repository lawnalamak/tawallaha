import {
  emailStartSchema,
  emailVerifySchema,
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
  async function request(path: string, init?: RequestInit, owner?: string | null) {
    try {
      return await fetcher(root + path, {
        credentials: 'include',
        signal: AbortSignal.timeout(20_000),
        ...init,
        headers: {
          // ترويسة مخصصة تمنع إرسال الأوامر من نموذج في موقع آخر (CSRF).
          'x-tawallaha-client': 'personal',
          // الخادم يرد 409 إن لم تكن الجلسة لهذا الحساب.
          ...(owner ? { 'x-tawallaha-account': owner } : {}),
          ...(typeof init?.body === 'string' ? { 'content-type': 'application/json' } : {}),
        },
      })
    } catch {
      throw new GatewayError('network', 'network')
    }
  }
  async function call(path: string, init?: RequestInit, owner?: string | null) {
    return read(await request(path, init, owner))
  }
  async function read(response: Response) {
    if (response.status === 409) throw new GatewayError('identity changed', 'identity')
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
  async function upload(command: Command, owner?: string | null): Promise<Command> {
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
      const stored = await call('/attachments', { method: 'POST', body: form }, owner)
      attachments.push({ ...item, url: String(stored.url) })
    }
    return { ...command, attachments }
  }
  return {
    mode: 'server',
    load: async () => parse(snapshotSchema, await call('/snapshot')),
    async send(command, owner) {
      const body = JSON.stringify(await upload(command, owner))
      return parse(snapshotSchema, await call('/commands', { method: 'POST', body }, owner))
    },
    async startEmail(email, lang) {
      const response = await request('/auth/email/start', {
        method: 'POST',
        body: JSON.stringify({ email, lang }),
      })
      // 429 هنا: طلب مبكر لرمز جديد، فلا نعيده تلقائيًا.
      if (response.status === 429) throw new GatewayError('throttled', 'rejected')
      return parse(emailStartSchema, await read(response))
    },
    async verifyEmail(challengeId, code) {
      const response = await request('/auth/email/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId, code }),
      })
      if (response.status === 410) return { state: 'expired' as const }
      if (response.status === 429) return { state: 'locked' as const }
      if (response.status === 400) {
        const body = await response.json().catch(() => null)
        return parse(emailVerifySchema, { state: 'invalid', attemptsLeft: body?.attemptsLeft })
      }
      const body = await read(response)
      return parse(emailVerifySchema, { state: 'verified', account: body?.account })
    },
    async startLink(phone) {
      const response = await request('/link', { method: 'POST', body: JSON.stringify({ phone }) })
      // 422: الخادم لم يُربط بخدمة واتساب بعد.
      if (response.status === 422) throw new GatewayError('unavailable', 'rejected')
      return parse(linkStartSchema, await read(response))
    },
    linkStatus: async (linkId) =>
      parse(linkStatusSchema, await call('/link/' + encodeURIComponent(linkId))),
    unlink: async () => void (await call('/session', { method: 'DELETE' })),
    deleteAccount: async () => void (await call('/account', { method: 'DELETE' })),
  }
}
