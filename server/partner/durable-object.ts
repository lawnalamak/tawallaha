/**
 * The portal as one Durable Object. The host adds the binding, exports a class built here and
 * passes /partner/v1/* to it; see docs/portals/partner/SERVER.md. It creates no partner and no
 * request of its own.
 */
import { createPartnerApi, type PartnerApiOptions } from './api'
import { durableStore, type ObjectStorage } from './durable-store'
import type { VerifiedPartner } from './partner-record'
import type { PartnerStore } from './store'

export type PortalDeps = Omit<PartnerApiOptions, 'store'>
export type ObjectState = { storage: ObjectStorage }

/** Public requests never carry this host name, so only the host's own code reaches the door. */
const INTERNAL_HOST = 'portal.internal'
const CLEAN_EVERY_MS = 3_600_000

export function partnerPortalObject<Env>(deps: (env: Env, storage: ObjectStorage) => PortalDeps) {
  return class PartnerPortal {
    readonly store: PartnerStore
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
      const api = createPartnerApi({ ...options, store: this.store })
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

    /** POST /verified-phone {phone, account?}: a session for a number WhatsApp has proven. */
    async verifiedPhone(api: ReturnType<typeof createPartnerApi>, url: URL, request: Request) {
      if (request.method !== 'POST' || url.pathname !== '/verified-phone')
        return new Response(null, { status: 404 })
      let cookie: string | null
      try {
        const body = (await request.json()) as { phone: string; account?: VerifiedPartner }
        cookie = await api.sessionForVerifiedPhone(body.phone, request, body.account)
      } catch {
        return Response.json({ error: 'invalid' }, { status: 422 })
      }
      if (!cookie) return Response.json({ error: 'no_partner' }, { status: 404 })
      return Response.json({ cookie }, { headers: { 'Cache-Control': 'no-store' } })
    }

    async alarm() {
      const now = (deps(this.env, this.ctx.storage).now ?? Date.now)()
      const next = await this.store.purge(now)
      if (next === null) await this.ctx.storage.deleteAlarm()
      else await this.ctx.storage.setAlarm(Math.max(next, now + CLEAN_EVERY_MS))
    }
  }
}
