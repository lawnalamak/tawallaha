import { useSyncExternalStore } from 'react'

const subscribe = (cb: () => void) => {
  addEventListener('hashchange', cb)
  return () => removeEventListener('hashchange', cb)
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  const [path, search = ''] = hash.slice(1).split('?')
  return { parts: (path || '/').split('/').filter(Boolean).map(decodeURIComponent), params: Object.fromEntries(new URLSearchParams(search)) as Record<string, string> }
}

export const href = (path: string, params: Record<string, string | number | undefined> = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString()
  return `#${path}${q ? `?${q}` : ''}`
}
