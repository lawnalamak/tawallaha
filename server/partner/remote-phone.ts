import { payload, phoneOperation, phoneOrigin, phonePrefix, signature, validKey } from '../../shared/phone-transport'
import type { Binding } from './binding'

export function remotePhone(secret?: string, send: typeof fetch = (input, init) => globalThis.fetch(input, init)): Binding | undefined {
  if (!validKey(secret)) return
  return {
    async fetch(url, init) {
      const prefix = 'https://wa.internal/v1/partner/phone/'
      const action = url.slice(prefix.length)
      if (!url.startsWith(prefix) || !phoneOperation.test(action) ||
          init.method !== 'POST' || typeof init.body !== 'string')
        throw Error('unsupported phone operation')
      const at = String(Date.now())
      const nonce = crypto.randomUUID().replaceAll('-', '')
      const mac = await signature(secret, payload(action, at, nonce, init.body))
      const response = await send(phoneOrigin + phonePrefix + action, {
        method: 'POST',
        redirect: 'manual',
        signal: init.signal,
        body: init.body,
        headers: {
          'content-type': 'application/json',
          'x-tw-time': at,
          'x-tw-nonce': nonce,
          'x-tw-auth': mac,
        },
      })
      // The deployed Workers compatibility date supports manual redirects. Never forward signed headers.
      if (response.status >= 300 && response.status < 400) throw Error('phone redirect rejected')
      return response
    },
  }
}

// Keep diagnostics coarse and never include a response body, phone number or exception text.
export async function phoneStatus(binding: Binding) {
  try {
    const result = await binding.fetch('https://wa.internal/v1/partner/phone/ready', {
      method: 'POST', body: '{}', signal: AbortSignal.timeout(4500),
    })
    if (result.status !== 200) return 'upstream' as const
    const data = await result.json() as { ready?: unknown }
    return data?.ready === true ? 'ready' as const : 'invalid' as const
  } catch (err) {
    return err instanceof Error && ['AbortError', 'TimeoutError'].includes(err.name)
      ? 'timeout' as const : 'unreachable' as const
  }
}

export async function phoneReady(binding: Binding) {
  return (await phoneStatus(binding)) === 'ready'
}
