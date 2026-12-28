/**
 * The portal as a host would compose it, for wa-live.test.ts: the real Durable Object, binding
 * source, registry client and Resend mailer. Tests only.
 */
import { bindingSource, type Binding } from './binding'
import { partnerPortalObject, type PortalDeps } from './durable-object'
import { bindingPhone } from './phone'
import { bindingRegistry } from './registry'
import { resendMailer } from './resend'
import { switchboardSource } from './switchboard'
import { ORIGIN } from './testing'

type Env = {
  WHATSAPP: Binding
  /** Present only where a test connects a switchboard. */
  SWITCHBOARD?: Binding
  /** 'on' where a test opens the sign-in codes, as a host would with `codes: true`. */
  PHONE_CODES?: string
  PORTAL: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(r: Request): Promise<Response> }
  }
}

export class LivePortal extends partnerPortalObject<Env>((env): PortalDeps => ({
  origins: [ORIGIN],
  secret: 'test-only-secret',
  requests: bindingSource(env.WHATSAPP),
  registry: bindingRegistry(env.WHATSAPP),
  phone: {
    proofs: bindingPhone(env.WHATSAPP, { codes: env.PHONE_CODES === 'on' }),
    home: '/partners/portal/',
  },
  switchboard: env.SWITCHBOARD ? switchboardSource(env.SWITCHBOARD) : undefined,
  mailer: resendMailer('test-only-key', 'Tawallaha <codes@demo.example>'),
})) {}

export default {
  /** `X-Test-Store` picks another portal store, as a new host with empty storage would have. */
  fetch(request: Request, env: Env) {
    const name = request.headers.get('X-Test-Store') ?? 'portal'
    return env.PORTAL.get(env.PORTAL.idFromName(name)).fetch(request)
  },
}
