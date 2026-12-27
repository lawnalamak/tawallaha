import { useSyncExternalStore } from 'react'

export type Route = { path: string[]; query: URLSearchParams }
export function parseHash(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?')
  return {
    path: path.split('/').filter(Boolean).map(decodeURIComponent),
    query: new URLSearchParams(query),
  }
}
export const href = (path: string, query?: Record<string, string>) => {
  const search = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v)).toString()
  return `#/${path}${search ? `?${search}` : ''}`
}
export const navigate = (path: string, query?: Record<string, string>) => {
  location.hash = href(path, query)
}
/** Updates the filters in the address without adding a history entry. */
export const replace = (path: string, query?: Record<string, string>) => {
  history.replaceState(history.state, '', href(path, query))
  dispatchEvent(new HashChangeEvent('hashchange'))
}
const subscribe = (on: () => void) => {
  addEventListener('hashchange', on)
  return () => removeEventListener('hashchange', on)
}
export function useRoute() {
  return parseHash(useSyncExternalStore(subscribe, () => location.hash))
}
