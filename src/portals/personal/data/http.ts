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
 * الربط الحقيقي مع server/personal. المسارات موصوفة في
 * docs/portals/personal/API_REQUIREMENTS.md
 */
export function httpGateway(
  base: string,
  fetcher: typeof fetch = fetch,
  storage: Pick<typeof idb, 'get' | 'set' | 'del'> = idb,
): Gateway {
  const root = base.replace(/\/$/, '')
  /** رقم الحساب الذي خرج على هذا الجهاز دون اتصال، ولم يبلغ الخادم بعد. */
  const LEFT = 'logout'
  /**
   * إنهاء الجلسة وفتحها لا يتداخلان بين التبويبات: رد خروج أو حذف متأخر يمسح الكوكي،
   * فلا يصل بعد دخول جديد.
   */
  const exclusive = <T>(run: () => Promise<T>): Promise<T> =>
    globalThis.navigator?.locks
      ? (navigator.locks.request('tawallaha-session', run) as Promise<T>)
      : run()
  async function fetchApi(path: string, init?: RequestInit, owner?: string | null) {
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
  let settling: Promise<void> | null = null
  /** طلب واحد لإنهاء الجلسة مهما تعدد المنتظرون، فلا يصل ردّه بعد دخول جديد. */
  const settle = () => (settling ??= endSession().finally(() => (settling = null)))
  /** يُنهي الخروج المعلق. 401: انتهت أصلًا. 409: الجلسة الآن لحساب آخر فلا تُمس. */
  async function endSession() {
    const left = await storage.get<string>(LEFT)
    if (!left) return
    const response = await exclusive(() => fetchApi('/session', { method: 'DELETE' }, left))
    if (!response.ok && response.status !== 401 && response.status !== 409)
      throw new GatewayError('server ' + response.status, 'network')
    await storage.del(LEFT)
  }
  /** ما دام الخروج معلقًا فلا جلسة على هذا الجهاز: لا تحميل ولا إرسال باسمها. */
  const signedOut = () =>
    settle().catch(() => {
      throw new GatewayError('signed out', 'auth')
    })
  async function request(path: string, init?: RequestInit, owner?: string | null) {
    await settle()
    return fetchApi(path, init, owner)
  }
  /** طلب يغيّر كوكي الجلسة: دخول أو خروج أو حذف. */
  async function change(path: string, init?: RequestInit, owner?: string | null) {
    await settle()
    return exclusive(() => fetchApi(path, init, owner))
  }
  /** دون حساب معروض لا يُطلب خروج ولا حذف. */
  function named(owner: string | null): string {
    if (!owner) throw new GatewayError('no account shown', 'identity')
    return owner
  }
  async function call(path: string, init?: RequestInit, owner?: string | null) {
    return read(await request(path, init, owner))
  }
  async function read(response: Response) {
    if (response.status === 409) throw new GatewayError('identity changed', 'identity')
    if (response.status === 401) throw new GatewayError('unauthorized', 'auth')
    if (response.status === 408 || response.status === 429 || response.status >= 500)
      throw new GatewayError('server ' + response.status, 'network')
    if (response.status === 400 && (await response.json().catch(() => null))?.error === 'changed')
      throw new GatewayError('changed', 'rejected')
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
    async load() {
      await signedOut()
      return parse(snapshotSchema, await call('/snapshot'))
    },
    async send(command, owner) {
      await signedOut()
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
      const response = await change('/auth/email/verify', {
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
    async startLink(phone, owner) {
      const ask = () => change('/link', { method: 'POST', body: JSON.stringify({ phone }) }, owner)
      let response = await ask()
      if (response.status === 409 && !owner) {
        // خادم 79d7ede: كوكي جلسة منتهية تمنع الربط. خروج باسم لا يطابق أحدًا يمسحها إن كانت
        // منتهية، ويُرفض دون أي أثر إن كانت حية.
        await change('/session', { method: 'DELETE' }, 'ended')
        response = await ask()
      }
      // 422: الخادم لم يُربط بخدمة واتساب بعد.
      if (response.status === 422) throw new GatewayError('unavailable', 'rejected')
      return parse(linkStartSchema, await read(response))
    },
    linkStatus: async (linkId) =>
      parse(linkStatusSchema, await read(await change('/link/' + encodeURIComponent(linkId)))),
    async unlink(shown) {
      const owner = named(shown)
      try {
        await read(await change('/session', { method: 'DELETE' }, owner))
      } catch (error) {
        if (!(error instanceof GatewayError) || error.kind !== 'network') throw error
        // لا نقول «خرجت» إلا إذا حُفظ الخروج ليُنهى لاحقًا، حتى بعد إغلاق التطبيق.
        if (!(await storage.set(LEFT, owner))) {
          await storage.del(LEFT)
          throw error
        }
        return 'pending'
      }
    },
    async deleteAccount(shown) {
      const owner = named(shown)
      await read(await change('/account', { method: 'DELETE' }, owner))
    },
  }
}
