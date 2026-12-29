/**
 * The session cookie can change under an open screen: it ends, or another tab signs in as someone
 * else. Everything a signed-in screen reads or writes passes through here, bound to the identity the
 * screen was drawn for, so two accounts or two roles are never mixed.
 */
import {
  PartnerError,
  identityKey as identity,
  type PartnerGateway,
  type Session,
} from '../../../../shared/contracts/partner'
import type { DispatchSnapshot } from '../../../../shared/contracts/partner/dispatch'
import type { DispatchGateway } from '../data/dispatch'

export { identity }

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

/** Reads and writes that only answer the account a screen was drawn for. */
function barrier(expected: string, session: () => Promise<Session | null>, refused: () => void) {
  async function confirm(seen?: string | null) {
    const now = await session()
    if (identity(now) !== expected || (seen !== undefined && seen !== expected))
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
      // The account changed after the check: read it again so the screen follows.
      if (error instanceof PartnerError && error.message === 'account_changed') await session()
      throw error
    }
  }
  return { confirm, read, write }
}

export function guard(
  gateway: PartnerGateway,
  expected: string,
  session: () => Promise<Session | null>,
  /** The server refused data or a write with 401, whatever the session says. */
  refused: () => void,
): PartnerGateway {
  // With a server, each request also names this identity, which closes the gap between check and send.
  const target = gateway.boundTo?.(expected) ?? gateway
  const { read, write } = barrier(expected, session, refused)
  return {
    mode: gateway.mode,
    session: () => gateway.session(),
    signOut: () => gateway.signOut(),
    subscribe: (listener) => gateway.subscribe(listener),
    emailStart: (...args) => gateway.emailStart(...args),
    emailVerify: (...args) => gateway.emailVerify(...args),
    emailRegister: (...args) => gateway.emailRegister(...args),
    workspace: () => read(() => target.workspace()),
    dashboard: (...args) => read(() => target.dashboard(...args)),
    list: (...args) => read(() => target.list(...args)),
    get: (...args) => read(() => target.get(...args)),
    openInvite: (...args) => read(() => target.openInvite(...args)),
    act: (...args) => write(() => target.act(...args)),
    command: (...args) => write(() => target.command(...args)),
    emailResend: (...args) => write(() => target.emailResend(...args)),
    linkEmailStart: (...args) => write(() => target.linkEmailStart(...args)),
    linkEmailVerify: (...args) => write(() => target.linkEmailVerify(...args)),
  }
}

/** The same guard for task distribution. A snapshot also has to name the screen's own account. */
export function guardDispatch(
  gateway: DispatchGateway,
  expected: string,
  session: () => Promise<Session | null>,
  refused: () => void,
): DispatchGateway {
  const target = gateway.boundTo(expected)
  const { confirm, read, write } = barrier(expected, session, refused)
  /** The snapshot says whose it is, so a mix-up is caught even if the session looks unchanged. */
  async function mine<T extends DispatchSnapshot | null>(answer: Promise<T>): Promise<T> {
    const data = await answer
    if (data) await confirm(`${data.businessId}:${data.employeeId}:${data.role}`)
    return data
  }
  return {
    boundTo: (identity) => gateway.boundTo(identity),
    subscribe: (listener) => gateway.subscribe(listener),
    snapshot: () => mine(read(() => target.snapshot())),
    act: (...args) => mine(write(() => target.act(...args))),
    invites: () => target.invites(),
    answerInvite: (...args) => target.answerInvite(...args),
    registerDevice: (...args) => write(() => target.registerDevice(...args)),
    removeDevice: (...args) => write(() => target.removeDevice(...args)),
  }
}
