import { useSyncExternalStore } from 'react'

/** توجيه بالهاش: يعمل من أي مجلد وبدون إعداد خادم، والروابط المباشرة تفتح الطلب نفسه. */
const subscribe = (notify: () => void) => {
  addEventListener('hashchange', notify)
  return () => removeEventListener('hashchange', notify)
}
const current = () => location.hash.replace(/^#/, '') || '/'
export const useRoute = () => useSyncExternalStore(subscribe, current, () => '/')
export const go = (path: string, replace = false) => {
  if (replace) location.replace('#' + path)
  else location.hash = path
}
export function match(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split('/')
  const actual = path.split('?')[0].split('/')
  if (expected.length !== actual.length) return null
  const params: Record<string, string> = {}
  for (const [i, part] of expected.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(actual[i])
    else if (part !== actual[i]) return null
  }
  return params
}
