import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ApiError, type AdminApi, type Permission, type Session } from '../../../../../shared/contracts/admin/index.js'

export interface App {
  api: AdminApi
  session: Session
  can: (p: Permission) => boolean
  /** Changes after every mutation or reconnect so mounted screens reload. */
  revision: number
  refresh: () => void
  /** Changes when the records come to be read from somewhere else: what was loaded before is dropped. */
  source: number
  sourceChanged: () => void
}
export const AppContext = createContext<App | null>(null)
export const useApp = () => useContext(AppContext)!

export interface Loaded<T> {
  data?: T; error?: ApiError; loading: boolean; at?: number
  /** No answer within RENEW_MS. */
  late?: boolean
}

/** How long an answer that is being read again stays on screen. A quick re-read replaces it without a blink. */
const RENEW_MS = 1_000

/**
 * Loads data and ignores out-of-order responses. What it holds is dropped when a reload fails, when a reload is
 * late, and at once when the source changes (unless it is what tells which source that is: `acrossSources`).
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], pollMs?: number, { acrossSources = false } = {}): Loaded<T> {
  const { revision, source } = useApp()
  const from = acrossSources ? 0 : source
  const [state, setState] = useState<Loaded<T> & { from: number }>({ loading: true, from })
  const [tick, setTick] = useState(0)
  const waiting = useRef(false)
  /** Since when there has been no answer. A newer question does not give the old answer more time. */
  const unanswered = useRef(0)
  useEffect(() => {
    if (!pollMs) return
    // Asking again while unanswered would drop the older question before it could time out, and leave old figures up.
    const id = setInterval(() => !waiting.current && setTick((t) => t + 1), pollMs)
    return () => clearInterval(id)
  }, [pollMs])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps)
  useEffect(() => {
    let stale = false
    waiting.current = true
    unanswered.current ||= Date.now()
    setState((s) => (s.from === from ? { ...s, loading: true } : { loading: true, from }))
    const late = setTimeout(() => setState((s) => ({ ...s, data: undefined, late: true })), unanswered.current + RENEW_MS - Date.now())
    const settled = () => {
      clearTimeout(late)
      waiting.current = false
      unanswered.current = 0
    }
    run().then(
      (data) => {
        if (stale) return
        settled()
        setState({ data, loading: false, at: Date.now(), from })
      },
      (error: unknown) => {
        const failure = error instanceof ApiError ? error : new ApiError('server', String(error))
        if (stale) return
        settled()
        // Data that could not be re-confirmed is never left on screen.
        setState({ loading: false, error: failure, from })
      },
    )
    return () => {
      stale = true
      clearTimeout(late)
    }
  }, [run, revision, tick, from])
  // Not even the render that first hears of another source paints what the previous one gave.
  return state.from === from ? state : { loading: true }
}

/** Storage can be unavailable or blocked; preferences are a convenience only. */
export const prefs = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`tw-admin:${key}`)
      return raw === null ? fallback : (JSON.parse(raw) as T)
    } catch {
      return fallback
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`tw-admin:${key}`, JSON.stringify(value))
    } catch {
      /* ignore */
    }
  },
}
