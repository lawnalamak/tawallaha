/**
 * Task distribution, team invitations and device registration: the routes of
 * shared/contracts/partner/dispatch.ts. A server that does not offer them yet answers 404, and the
 * app then keeps to what it already does.
 */
import { z } from 'zod'
import { PartnerError } from '../../../../shared/contracts/partner'
import {
  deviceReceipt,
  dispatchPaths,
  dispatchSnapshot,
  teamInvite,
  type DispatchAction,
  type DispatchSnapshot,
} from '../../../../shared/contracts/partner/dispatch'
import { changes, type Changes } from './changes'
import { transport } from './transport'

export type TeamInvite = z.infer<typeof teamInvite>
export type DeviceReceipt = z.infer<typeof deviceReceipt>
export type DevicePlatform = 'ios' | 'android' | 'web'

export type DispatchGateway = {
  /** null: the server does not offer task distribution. */
  snapshot(): Promise<DispatchSnapshot | null>
  act(action: DispatchAction, key: string): Promise<DispatchSnapshot>
  /** For a number that was just proven. null: the server does not offer invitations. */
  invites(): Promise<TeamInvite[] | null>
  answerInvite(inviteId: string, accept: boolean, key: string): Promise<void>
  registerDevice(platform: DevicePlatform, token: string, key: string): Promise<DeviceReceipt>
  removeDevice(deviceId: string, key: string): Promise<void>
  subscribe(listener: () => void): () => void
  boundTo(identity: string): DispatchGateway
}

const invites = z.array(teamInvite).max(20)
const ASK_AGAIN_AFTER = 5 * 60_000
type Probe = (ask: () => Promise<DispatchSnapshot>) => Promise<DispatchSnapshot | null>

/** Turns "this route does not exist" into null; every other failure is passed on. */
const offered = <T>(answer: Promise<T>) =>
  answer.catch((error: unknown) => {
    if (error instanceof PartnerError && error.code === 'not_found') return null
    throw error
  })

export function httpDispatch(
  base = '',
  fetcher: typeof fetch = fetch,
  /** How often an open screen re-reads, or a watcher shared with another client. */
  watch: number | Changes = 15_000,
  now: () => number = Date.now,
): DispatchGateway {
  /** Asking a server that has no such route on every refresh would only repeat the same answer. */
  let missingUntil = 0
  const probe: Probe = async (ask) => {
    if (now() < missingUntil) return null
    const answer = await offered(ask())
    if (answer === null) missingUntil = now() + ASK_AGAIN_AFTER
    return answer
  }
  return client(base, fetcher, typeof watch === 'number' ? changes(watch) : watch, probe, null)
}

function client(
  base: string,
  fetcher: typeof fetch,
  watch: Changes,
  probe: Probe,
  screen: string | null,
): DispatchGateway {
  const call = transport(base, fetcher, screen)
  const device = (body: object, key: string) =>
    call(['POST', dispatchPaths.devices], deviceReceipt, { body, key })
  return {
    boundTo: (identity) => client(base, fetcher, watch, probe, identity),
    subscribe: watch.subscribe,
    snapshot: () => probe(() => call(['GET', dispatchPaths.snapshot], dispatchSnapshot)),
    async act(action, key) {
      try {
        const next = await call(['POST', dispatchPaths.action], dispatchSnapshot, { body: action, key })
        watch.changed()
        return next
      } catch (error) {
        // Someone else changed the task: read it again, and let the person decide again.
        if (error instanceof PartnerError && (error.code === 'conflict' || error.code === 'not_found'))
          watch.changed()
        throw error
      }
    },
    invites: () => offered(call(['GET', dispatchPaths.join], invites)),
    async answerInvite(inviteId, accept, key) {
      await call(['POST', dispatchPaths.join], z.undefined(), { body: { inviteId, accept }, key })
    },
    registerDevice: (platform, token, key) => device({ type: 'subscribe', platform, token }, key),
    async removeDevice(deviceId, key) {
      await device({ type: 'unsubscribe', deviceId }, key)
    },
  }
}
