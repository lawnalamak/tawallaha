/**
 * The session cookie can change under an open screen: it ends, or another tab signs in as someone
 * else. Everything a signed-in screen reads or writes passes through here, bound to the identity the
 * screen was drawn for, so two accounts or two roles are never mixed.
 */
import { PartnerError, type PartnerGateway, type Session } from '../../../../shared/contracts/partner'

export const identity = (session: Session | null) =>
  session && `${session.businessId}:${session.employeeId}:${session.role}`

/**
 * Every call gets an answer to a request made after it asked. Callers in the same turn share one
 * request, and an answer that arrives after a newer one is dropped.
 */
export function sessionReader(
  read: () => Promise<Session | null>,
  apply: (session: Session | null) => void,
) {
  let started = 0
  let applied = 0
  let newest: Session | null = null
  let queued: Promise<Session | null> | null = null

  async function run() {
    queued = null
    const turn = ++started
    let session: Session | null
    try {
      session = await read()
    } catch (error) {
      if (turn < applied) return newest
      throw error
    }
    if (turn < applied) return newest
    applied = turn
    newest = session
    apply(session)
    return session
  }
  return () => (queued ??= Promise.resolve().then(run))
}

const isRefusal = (error: unknown) => error instanceof PartnerError && error.code === 'unauthorized'

export function guard(
  gateway: PartnerGateway,
  expected: string,
  session: () => Promise<Session | null>,
  /** The server refused data or a write with 401, whatever the session says. */
  refused: () => void,
): PartnerGateway {
  async function confirm() {
    const now = await session()
    if (identity(now) !== expected)
      throw new PartnerError('unauthorized', now ? 'account_changed' : 'unauthorized')
  }
  /** Data is handed over only if the session is still the same once it has arrived. */
  async function read<T>(send: () => Promise<T>): Promise<T> {
    let data: T
    try {
      data = await send()
    } catch (error) {
      if (isRefusal(error)) refused()
      if (!(error instanceof PartnerError && error.code === 'network')) await confirm()
      throw error
    }
    await confirm()
    return data
  }
  /** A write is not sent once the screen's account is gone. */
  async function write<T>(send: () => Promise<T>): Promise<T> {
    await confirm()
    try {
      return await send()
    } catch (error) {
      if (isRefusal(error)) refused()
      throw error
    }
  }
  return {
    mode: gateway.mode,
    session: () => gateway.session(),
    signOut: () => gateway.signOut(),
    subscribe: (listener) => gateway.subscribe(listener),
    emailStart: (...args) => gateway.emailStart(...args),
    emailVerify: (...args) => gateway.emailVerify(...args),
    emailRegister: (...args) => gateway.emailRegister(...args),
    workspace: () => read(() => gateway.workspace()),
    dashboard: (...args) => read(() => gateway.dashboard(...args)),
    list: (...args) => read(() => gateway.list(...args)),
    get: (...args) => read(() => gateway.get(...args)),
    openInvite: (...args) => read(() => gateway.openInvite(...args)),
    act: (...args) => write(() => gateway.act(...args)),
    command: (...args) => write(() => gateway.command(...args)),
    emailResend: (...args) => write(() => gateway.emailResend(...args)),
    linkEmailStart: (...args) => write(() => gateway.linkEmailStart(...args)),
    linkEmailVerify: (...args) => write(() => gateway.linkEmailVerify(...args)),
  }
}
