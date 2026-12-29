/** The worker durable.test.ts bundles: the real object with fake mail, record and clock. Tests only. */
import { bindingSource, type Binding } from './binding'
import { partnerPortalObject, type ObjectState, type PortalDeps } from './durable-object'
import { phoneStandIn } from './phone-standin.testing'
import { bindingRegistry } from './registry'
import { fakeMailer, fakeRegistry, ORIGIN } from './testing'

const clock = { ahead: 0 }
const now = () => Date.now() + clock.ahead
const mailer = fakeMailer()
const registry = fakeRegistry(Date.now)
const settings = { unconfigured: false, slowMail: 0, attempts: 0, team: false }
const teamPhone = phoneStandIn(now, { codes: true })
const slowMailer: typeof mailer = {
  ...mailer,
  async sendCode(message) {
    settings.attempts++
    if (settings.slowMail) await new Promise((done) => setTimeout(done, settings.slowMail))
    return mailer.sendCode(message)
  },
}

/**
 * With a WHATSAPP binding the record and the partner registry are reached through it; without one
 * the record is the fake in memory and there is no registry.
 */
const Portal = partnerPortalObject((env: { WHATSAPP?: Binding }): PortalDeps => ({
  mailer: slowMailer,
  requests: env?.WHATSAPP ? bindingSource(env.WHATSAPP, { timeoutMs: 2000 }) : registry,
  registry: env?.WHATSAPP ? bindingRegistry(env.WHATSAPP, { timeoutMs: 2000 }) : undefined,
  phone: { proofs: settings.team ? teamPhone : phoneStandIn(), home: '/partners/portal/' },
  portalOffers: settings.team,
  secret: settings.unconfigured ? '' : 'test-only-secret',
  origins: [ORIGIN],
  now,
}))

export class TestPortal extends Portal {
  constructor(
    private state: ObjectState,
    env: { WHATSAPP?: Binding },
  ) {
    super(state, env)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/test/')) return super.fetch(request)
    const body = (await request.json()) as {
      down?: boolean
      ahead?: number
      on?: boolean
      slow?: number
      failing?: boolean
    }
    const reply = (value: unknown) => Response.json(value ?? null)
    switch (url.pathname.slice('/test/'.length)) {
      case 'team':
        settings.team = !!body.on
        return reply(null)
      case 'team-code':
        return reply(teamPhone.sent.at(-1)?.code)
      case 'code':
        return reply(mailer.sent.at(-1)?.code)
      case 'attempts':
        return reply(settings.attempts)
      case 'mail':
        settings.slowMail = body.slow ?? 0
        mailer.failing = !!body.failing
        return reply(mailer.sent.length)
      case 'applied':
        return reply(registry.applyCalls)
      case 'down':
        registry.down = !!body.down
        return reply(null)
      case 'unconfigured':
        settings.unconfigured = !!body.on
        return reply(null)
      case 'keys':
        return reply([...(await this.state.storage.list({ prefix: '' })).keys()])
      case 'dump':
        return reply([...(await this.state.storage.list({ prefix: '' })).entries()])
      case 'alarm-at':
        return reply(await this.state.storage.getAlarm())
      case 'alarm':
        clock.ahead = body.ahead ?? 0
        await this.alarm()
        clock.ahead = 0
        return reply(null)
      case 'atomic': {
        const probe = 'probe@demo.example'
        await this.store
          .transaction(async (tx) => {
            await tx.putSends(probe, [1])
            throw Error('stop')
          })
          .catch(() => {})
        const kept = (await this.store.transaction((tx) => tx.sends(probe))).length > 0
        await Promise.all(
          Array.from({ length: 20 }, () =>
            this.store.transaction(async (tx) => {
              const before = await tx.sends(probe)
              // Something that is not storage, where another request could otherwise slip in.
              await crypto.subtle.digest('SHA-256', new TextEncoder().encode(probe))
              await tx.putSends(probe, [...before, Date.now()])
            }),
          ),
        )
        const sends = (await this.store.transaction((tx) => tx.sends(probe))).length
        await this.store.transaction((tx) => tx.putSends(probe, []))
        // A transaction that is still waiting, then fails, must not take a neighbour's write with it.
        const failing = this.store.transaction(async (tx) => {
          await tx.putSends('failing@demo.example', [1])
          await new Promise((done) => setTimeout(done, 50))
          throw Error('stop')
        })
        const neighbour = this.store.transaction((tx) => tx.putSends('neighbour@demo.example', [1]))
        await Promise.allSettled([failing, neighbour])
        const left = await this.store.transaction(async (tx) => [
          (await tx.sends('failing@demo.example')).length,
          (await tx.sends('neighbour@demo.example')).length,
        ])
        return reply({ kept, sends, left })
      }
      default:
        return new Response(null, { status: 404 })
    }
  }
}

export default {
  fetch(
    request: Request,
    env: {
      PORTAL: {
        idFromName(n: string): unknown
        get(id: unknown): { fetch(r: Request): Promise<Response> }
      }
    },
  ) {
    return env.PORTAL.get(env.PORTAL.idFromName('portal')).fetch(request)
  },
}
