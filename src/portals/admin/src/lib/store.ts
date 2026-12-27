import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { ApiError, type AdminApi, type Permission, type Session } from '../../../../../shared/contracts/admin/index.js'

export interface App {
  api: AdminApi
  session: Session
  can: (p: Permission) => boolean
  /** Changes after every mutation or reconnect so mounted screens reload. */
  revision: number
  refresh: () => void
}
export const AppContext = createContext<App | null>(null)
export const useApp = () => useContext(AppContext)!

export interface Loaded<T> { data?: T; error?: ApiError; loading: boolean; at?: number }

/** Loads data, drops it when a reload fails, and ignores out-of-order responses. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], pollMs?: number): Loaded<T> {
  const { revision } = useApp()
  const [state, setState] = useState<Loaded<T>>({ loading: true })
  const [tick, setTick] = useState(0)
  const waiting = useRef(false)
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
    setState((s) => ({ ...s, loading: true }))
    run().then(
      (data) => {
        if (stale) return
        waiting.current = false
        setState({ data, loading: false, at: Date.now() })
      },
      (error: unknown) => {
        const failure = error instanceof ApiError ? error : new ApiError('server', String(error))
        if (stale) return
        waiting.current = false
        // Data that could not be re-confirmed is never left on screen.
        setState({ loading: false, error: failure })
      },
    )
    return () => {
      stale = true
    }
  }, [run, revision, tick])
  return state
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
