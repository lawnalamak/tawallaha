/**
 * Where a signed-out person was heading. Only a request or an invitation inside the portal is ever
 * kept, never an address. It is used once and lasts half an hour.
 *
 * Each tab keeps its own, so tabs never send each other anywhere. It is handed to another tab only
 * when the person leaves for WhatsApp, because the link that comes back may open a new one. A
 * request left behind by a session that ended is for that account alone.
 */
import { inviteCode } from '../../../../shared/contracts/partner'

/** Outside the prefix of the sign-in steps, which signing in clears. */
const KEY = 'tawallaha.next'
const LIFETIME = 30 * 60_000

type Saved = { path: string; at: number; owner?: string }

export function safeDestination(hash: string): string | null {
  if (!hash.startsWith('#/')) return null
  const path = hash.slice(2).split('?')[0]
  if (/^requests\/[A-Za-z0-9_-]{1,80}(\/offer)?$/.test(path)) return path
  const [page, code, ...rest] = path.split('/')
  return page === 'invite' && !rest.length && inviteCode.safeParse(code).success ? path : null
}

/** Reaching a storage object can itself throw where storage is blocked. */
const tab = () => sessionStorage
const shared = () => localStorage

function read(store: () => Storage): Saved | null {
  try {
    return JSON.parse(store().getItem(KEY) ?? 'null') as Saved | null
  } catch {
    return null
  }
}

function write(store: () => Storage, saved: Saved | null) {
  try {
    if (saved) store().setItem(KEY, JSON.stringify(saved))
    else store().removeItem(KEY)
  } catch {
    /* without storage the person opens the request again */
  }
}

let switching = false
/** The person asked to sign in as someone else: what they are looking at goes with them. */
export function switchingAccount() {
  switching = true
}

/** `owner` is the business whose session just ended here, if one did. */
export function rememberDestination(hash: string, now = Date.now(), owner?: string) {
  const path = safeDestination(hash)
  if (!path) return
  // An invitation is meant to be opened by whoever it names; the server decides.
  const bound = switching || path.startsWith('invite/') ? undefined : owner
  switching = false
  write(tab, { path, at: now, ...(bound ? { owner: bound } : {}) })
}

/** This tab is about to leave for WhatsApp: let the tab that comes back know where it was going. */
export function leaveForWhatsApp(now = Date.now()) {
  const own = read(tab)
  write(shared, own && { ...own, at: now })
}

export function forgetDestination() {
  write(tab, null)
  write(shared, null)
}

/**
 * This tab's own destination. Only a tab with none takes the shared one, which nothing but leaving
 * for WhatsApp writes.
 */
function pending(now: number) {
  const saved = read(tab) ?? read(shared)
  if (!saved || now - saved.at > LIFETIME) return null
  return safeDestination(`#/${saved.path}`) ? saved : null
}

export const peekDestination = (now = Date.now()) => pending(now)?.path ?? null

/** `business` is who just signed in. Used once, whether or not it is theirs. */
export function takeDestination(now = Date.now(), business?: string) {
  const saved = pending(now)
  const path = saved?.path ?? read(tab)?.path
  write(tab, null)
  if (read(shared)?.path === path) write(shared, null)
  if (!saved || (saved.owner && business && saved.owner !== business)) return null
  return saved.path
}
