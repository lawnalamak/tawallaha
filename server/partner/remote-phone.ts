import { payload, phoneOperation, phoneOrigin, phonePrefix, signature, validKey } from '../../shared/phone-transport'
import type { Binding } from './binding'

export function remotePhone(secret?: string, send: typeof fetch = fetch): Binding | undefined {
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
      return send(phoneOrigin + phonePrefix + action, {
        method: 'POST',
        redirect: 'error',
        signal: init.signal,
        body: init.body,
        headers: {
          'content-type': 'application/json',
          'x-tw-time': at,
          'x-tw-nonce': nonce,
          'x-tw-auth': mac,
        },
      })
    },
  }
}

export async function phoneReady(binding: Binding) {
  try {
    const result = await binding.fetch('https://wa.internal/v1/partner/phone/ready', {
      method: 'POST', body: '{}', signal: AbortSignal.timeout(3000),
    })
    return result.status === 200 && (await result.json() as { ready?: unknown }).ready === true
  } catch {
    return false
  }
}
