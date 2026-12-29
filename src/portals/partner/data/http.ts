/** Client for the proposed partner API (docs/portals/partner/API_REQUIREMENTS.md). */
import { z } from 'zod'
import {
  PartnerError,
  ROUTES,
  dashboard,
  emailChallenge,
  emailResult,
  inviteTarget,
  listResult,
  partnerRequest,
  session,
  workspace,
  type PartnerGateway,
  type RequestCommand,
  type WorkspaceAction,
} from '../../../../shared/contracts/partner'
import { changes, type Changes } from './changes'
import { transport } from './transport'

export function httpGateway(
  base = '',
  fetcher: typeof fetch = fetch,
  /** How often an open screen re-reads, or a watcher shared with another client. */
  watch: number | Changes = 15_000,
): PartnerGateway {
  return client(base, fetcher, typeof watch === 'number' ? changes(watch) : watch, null)
}

/** One view of the service: `screen` is the identity it was drawn for, or null before sign-in. */
function client(
  base: string,
  fetcher: typeof fetch,
  watch: Changes,
  screen: string | null,
): PartnerGateway {
  const call = transport(base, fetcher, screen)
  const changed = watch.changed
  const auth = { entry: true }
  /** Screens reload after a write instead of waiting for the next poll. */
  const noted = async <T>(write: Promise<T>) => {
    const result = await write
    changed()
    return result
  }
  return {
    mode: 'live',
    boundTo: (identity) => client(base, fetcher, watch, identity),
    async session() {
      try {
        return await call(ROUTES.session, session.nullable(), auth)
      } catch (e) {
        if (e instanceof PartnerError && e.code === 'unauthorized') return null
        throw e
      }
    },
    async signOut() {
      try {
        await call(ROUTES.signOut, z.undefined(), { body: {}, ...auth })
      } catch (e) {
        // Already signed out on the server is the outcome that was asked for.
        if (!(e instanceof PartnerError && e.code === 'unauthorized')) throw e
      }
      changed()
    },
    emailStart: (email) => call(ROUTES.emailStart, emailChallenge, { body: { email }, ...auth }),
    emailResend: (challengeId) =>
      call(ROUTES.emailResend, emailChallenge, { body: { challengeId }, ...auth }),
    emailVerify: (challengeId, code) =>
      call(ROUTES.emailVerify, emailResult, { body: { challengeId, code }, ...auth }),
    emailRegister: (data, key) => call(ROUTES.emailRegister, session, { body: data, key, ...auth }),
    linkEmailStart: (email) => call(ROUTES.linkEmailStart, emailChallenge, { body: { email }, ...auth }),
    async linkEmailVerify(challengeId, code) {
      await call(ROUTES.linkEmailVerify, z.undefined(), { body: { challengeId, code }, ...auth })
      changed()
    },
    openInvite: (code) => call(ROUTES.openInvite, inviteTarget, { body: { code }, named404: true }),
    workspace: () => call(ROUTES.workspace, workspace),
    act: (action: WorkspaceAction, key) => noted(call(ROUTES.act, workspace, { body: action, key })),
    dashboard: () => call(ROUTES.dashboard, dashboard),
    list: (query) => call(ROUTES.list, listResult, { query }),
    get: (id) => call(ROUTES.get, partnerRequest, { id, counted: true }),
    async command(id, command: RequestCommand, key, seen) {
      try {
        return await noted(call(ROUTES.command, partnerRequest, { id, body: command, key, seen }))
      } catch (error) {
        // The screen is behind the record: read it again before anything else is decided.
        if (error instanceof PartnerError && error.code === 'conflict') changed()
        throw error
      }
    },
    subscribe: watch.subscribe,
  }
}
