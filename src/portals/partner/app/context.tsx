import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  PartnerError,
  type ErrorCode,
  type PartnerGateway,
  type Role,
  type Workspace,
  type WorkspaceAction,
  type Permission,
  type RequestCommand,
} from '../../../../shared/contracts/partner'
import type {
  Capability,
  DispatchAction,
  DispatchSnapshot,
} from '../../../../shared/contracts/partner/dispatch'
import { canRunAction, canRunCommand, type Server } from '../domain/capabilities'
import { actionPermission, allows, commandPermission } from '../domain/permissions'
import { LOCALES, formatters, type Dictionary, type Formatters, type Locale } from '../i18n'
import type { DispatchGateway } from '../data/dispatch'
import type { SimulatorGateway } from '../data/simulator/gateway'

export type App = {
  gateway: PartnerGateway
  dispatch: DispatchGateway
  /** Present only in the preview and tests. */
  simulator: SimulatorGateway | null
  t: Dictionary
  f: Formatters
  locale: Locale
  setLocale: (locale: Locale) => void
  toast: (message: string, bad?: boolean) => void
  message: { text: string; bad: boolean } | null
}
export const AppContext = createContext<App | null>(null)
export function useApp() {
  const app = useContext(AppContext)
  if (!app) throw Error('AppContext missing')
  return app
}

export function errorText(t: Dictionary, error: unknown) {
  if (error instanceof PartnerError) {
    const detail = t.error[error.message as keyof Dictionary['error']]
    return detail ?? t.error[error.code]
  }
  return t.error.network
}

const prefs = {
  read(key: string) {
    try {
      return localStorage.getItem(`tawallaha.partner.${key}`)
    } catch {
      return null
    }
  },
  write(key: string, value: string) {
    try {
      localStorage.setItem(`tawallaha.partner.${key}`, value)
    } catch {
      /* preference only */
    }
  },
}

export function AppProvider({
  gateway,
  dispatch,
  simulator,
  children,
}: {
  gateway: PartnerGateway
  dispatch: DispatchGateway
  simulator: SimulatorGateway | null
  children: ReactNode
}) {
  const [locale, setLocaleState] = useState<Locale>(() => (prefs.read('locale') === 'en' ? 'en' : 'ar'))
  const [message, setMessage] = useState<{ text: string; bad: boolean; n: number } | null>(null)
  const setLocale = useCallback((next: Locale) => {
    prefs.write('locale', next)
    setLocaleState(next)
  }, [])
  const toast = useCallback(
    (text: string, bad = false) => setMessage((m) => ({ text, bad, n: (m?.n ?? 0) + 1 })),
    [],
  )
  useEffect(() => {
    const { dir, dictionary } = LOCALES[locale]
    document.documentElement.lang = locale
    document.documentElement.dir = dir
    document.title = `${dictionary.app.name} · ${dictionary.app.portal}`
  }, [locale])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.bad ? 6000 : 3500)
    return () => clearTimeout(timer)
  }, [message])
  const value: App = {
    gateway,
    dispatch,
    simulator,
    locale,
    setLocale,
    toast,
    message,
    t: LOCALES[locale].dictionary,
    f: formatters(locale),
  }
  return (
    <AppContext.Provider value={value}>
      {children}
      <Toast />
    </AppContext.Provider>
  )
}

/** Loads through the gateway and reloads whenever it reports a change. */
export function useData<T>(load: (gateway: PartnerGateway) => Promise<T>, deps: unknown[]) {
  const { gateway } = useApp()
  const [state, setState] = useState<{ data?: T; error?: unknown }>({})
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load
  const run = useCallback(async () => {
    const turn = ++latest.current
    try {
      const data = await loader.current(gateway)
      if (turn === latest.current) setState({ data })
    } catch (error) {
      // Keep what is on screen: a failed refresh must not blank the page.
      if (turn === latest.current) setState((s) => ({ data: s.data, error }))
    }
  }, [gateway])
  useEffect(() => {
    void run()
    const stop = gateway.subscribe(() => void run())
    addEventListener('online', run)
    return () => {
      latest.current++
      stop()
      removeEventListener('online', run)
    }
  }, [gateway, run, ...deps])
  return { data: state.data, error: state.error, retry: run }
}

const newKey = () => crypto.randomUUID()

/**
 * Runs one write at a time. The idempotency key is kept while the same payload is retried after a
 * failure, so a request that did reach the server is not applied twice.
 */
export function useWrite() {
  const { t, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const pending = useRef<{ print: string; key: string } | null>(null)
  const write = useCallback(
    async <T,>(
      payload: unknown,
      send: (key: string) => Promise<T>,
      success?: string,
    ): Promise<T | undefined> => {
      if (running.current) return
      running.current = true
      setBusy(true)
      const print = JSON.stringify(payload)
      if (pending.current?.print !== print) pending.current = { print, key: newKey() }
      try {
        const result = await send(pending.current.key)
        pending.current = null
        if (success) toast(success)
        return result
      } catch (error) {
        const unsure: ErrorCode[] = ['network', 'unavailable']
        if (!(error instanceof PartnerError && unsure.includes(error.code))) pending.current = null
        toast(errorText(t, error), true)
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [t, toast],
  )
  return { busy, write }
}

type WorkspaceState = {
  ws: Workspace
  role: Role
  employeeId: string
  /** Task distribution as this employee may see it; null when the server does not offer it. */
  team: DispatchSnapshot | null
}
export const WorkspaceContext = createContext<WorkspaceState | null>(null)
export function useWorkspace() {
  const value = useContext(WorkspaceContext)
  if (!value) throw Error('WorkspaceContext missing')
  const { gateway, dispatch, simulator, t } = useApp()
  const { busy, write } = useWrite()
  const server: Server = {
    capabilities: value.team?.capabilities ?? [],
    preview: simulator !== null,
  }
  return {
    ...value,
    busy,
    server,
    can: (permission: Permission) => allows(value.role, permission),
    /** The server does this, and this role may ask for it. */
    performs: (type: WorkspaceAction['type']) =>
      canRunAction(type, server) && allows(value.role, actionPermission(type)),
    runs: (type: RequestCommand['type']) =>
      canRunCommand(type, server) && allows(value.role, commandPermission(type)),
    has: (capability: Capability) => server.capabilities.includes(capability),
    act: (action: WorkspaceAction, success: string = t.common.saved) =>
      write(action, (key) => gateway.act(action, key), success),
    /** Claim, assign, release, availability and the trip to the customer. */
    move: (action: DispatchAction, success: string = t.common.saved) =>
      write(action, (key) => dispatch.act(action, key), success),
  }
}

/** Also rendered inside dialogs: a modal dialog hides everything outside it. */
export function Toast() {
  const { message } = useApp()
  return (
    <div role="status" aria-live="polite">
      {message && <div className={`toast${message.bad ? ' bad' : ''}`}>{message.text}</div>}
    </div>
  )
}
