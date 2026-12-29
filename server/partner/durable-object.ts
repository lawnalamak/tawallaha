import { VoiceRoom } from './voice-room'
/**
 * The portal as one Durable Object. The host adds the binding, exports a class built here and
 * passes /partner/v1/* to it; see docs/portals/partner/SERVER.md. It creates no partner and no
 * request of its own.
 */
import { ZodError } from 'zod'
import { createPartnerApi, type PartnerApiOptions } from './api'
import { durableStore, type ObjectStorage } from './durable-store'
import { ApiError } from './errors'
import type { PartnerStore } from './store'

export type PortalDeps = Omit<PartnerApiOptions, 'store'>
export type ObjectState = { storage: ObjectStorage }

/** Public requests never carry this host name, so only the host's own code reaches the door. */
const INTERNAL_HOST = 'portal.internal'
const CLEAN_EVERY_MS = 3_600_000

export function partnerPortalObject<Env>(deps: (env: Env, storage: ObjectStorage) => PortalDeps) {
  return class PartnerPortal {
    readonly store: PartnerStore
    readonly room = new VoiceRoom()
    constructor(
      readonly ctx: ObjectState,
      readonly env: Env,
    ) {
      this.store = durableStore(ctx.storage)
    }

    async fetch(request: Request): Promise<Response> {
      const options = deps(this.env, this.ctx.storage)
      if (!options.secret || !options.origins.length)
        return Response.json({ error: 'unavailable' }, { status: 503 })
      const api = createPartnerApi({ ...options, store: this.store, room: this.room })
      const url = new URL(request.url)
      const response =
        url.hostname === INTERNAL_HOST
          ? await this.verifiedPhone(api, url, request)
          : await api.handle(request)
      const now = options.now ?? Date.now
      if (request.method !== 'GET') await this.cleanWithin(now() + CLEAN_EVERY_MS)
      return response
    }

    /** Brings the cleaning forward when it is unset, or waits for something long-lived. */
    async cleanWithin(soon: number) {
      const at = await this.ctx.storage.getAlarm()
      if (at === null || at > soon) await this.ctx.storage.setAlarm(soon)
    }

    /**
     * POST /verified-phone {phone, account?, proof: {id, state, expiresAt}}, with the signing-in
     * browser's Cookie header: one session for a number WhatsApp has proven.
     */
    async verifiedPhone(api: ReturnType<typeof createPartnerApi>, url: URL, request: Request) {
      if (request.method !== 'POST' || url.pathname !== '/verified-phone')
        return new Response(null, { status: 404 })
      const refuse = (status: number, error: string) =>
        Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return refuse(422, 'invalid')
      }
      try {
        const cookie = await api.sessionForPhoneProof(request, body)
        return Response.json({ cookie }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        if (error instanceof ApiError) return refuse(error.status, error.error)
        // An account the record would not accept.
        if (error instanceof ZodError) return refuse(422, 'invalid')
        return refuse(500, 'internal')
      }
    }

    async alarm() {
      const now = (deps(this.env, this.ctx.storage).now ?? Date.now)()
      const next = await this.store.purge(now)
      if (next === null) await this.ctx.storage.deleteAlarm()
      else await this.ctx.storage.setAlarm(Math.max(next, now + CLEAN_EVERY_MS))
    }
  }
}
