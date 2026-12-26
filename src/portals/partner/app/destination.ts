/**
 * Where a signed-out visitor was heading. Only a request or an invitation inside the portal is
 * ever kept, never an address. Kept in localStorage because the WhatsApp sign-in link may open a
 * new tab; it lasts half an hour and is used once.
 */
import { inviteCode } from '../../../../shared/contracts/partner'

const KEY = 'tawallaha.partner.next'
const LIFETIME = 30 * 60_000

export function safeDestination(hash: string): string | null {
  if (!hash.startsWith('#/')) return null
  const path = hash.slice(2).split('?')[0]
  if (/^requests\/[A-Za-z0-9_-]{1,80}(\/offer)?$/.test(path)) return path
  const [page, code, ...rest] = path.split('/')
  return page === 'invite' && !rest.length && inviteCode.safeParse(code).success ? path : null
}

export function rememberDestination(hash: string, now = Date.now()) {
  const path = safeDestination(hash)
  if (!path) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: now }))
  } catch {
    /* without storage the person opens the invitation again */
  }
}

export function forgetDestination() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* nothing kept */
  }
}

export function peekDestination(now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { path: string; at: number } | null
    if (!saved || now - saved.at > LIFETIME) return null
    return safeDestination(`#/${saved.path}`)
  } catch {
    return null
  }
}

export function takeDestination(now = Date.now()) {
  const path = peekDestination(now)
  forgetDestination()
  return path
}
