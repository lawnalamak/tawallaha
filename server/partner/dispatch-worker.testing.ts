/** Local runtime only. The public handler remains the real web host. */
import { seed } from '../../src/portals/partner/data/simulator/seed'
import { randomToken, sha256 } from './secrets'
import { PartnerPortal } from './web-host'
export { default } from './web-host'

export class DispatchFixture extends PartnerPortal {
  override async fetch(req: Request) {
    // Only reached directly through the test's object namespace, never through the web host.
    if (new URL(req.url).origin !== 'https://fixture.test') return super.fetch(req)
    const { op, id, state } = (await req.json()) as { op: string; id: string; state: string }
    if (op === 'state') {
      const key = 'invitation:biz_a:' + id
      const storage = this.ctx.storage
      const ticket = await storage.get<{ view: { state: string } }>(key)
      if (!ticket) throw Error('missing fixture')
      ticket.view.state = state
      await storage.put(key, ticket)
      return Response.json(true)
    }
    if (op === 'disable') {
      await this.store.transaction(async (tx) => {
        const business = (await tx.business('biz_a'))!
        business.employees.find((e) => e.id === id)!.state = 'disabled'
        await tx.putBusiness(business)
      })
      return Response.json(true)
    }
    const now = Date.now()
    const { biz_a: first, biz_b: second } = seed(now).businesses
    first.employees.push({ ...first.employees[0], role: 'agent', id: 'agent', phone: '966500000011' })
    first.employees.push({
      ...first.employees[0],
      role: 'agent',
      id: 'agent_a1',
      phone: '966500000012',
      branchIds: ['br_a1'],
    })
    first.employees[1].branchIds = ['br_a1']
    const cookies: Record<string, string> = {}
    await this.store.transaction(async (tx) => {
      for (const business of [first, second]) {
        await tx.putBusiness(business)
        for (const employee of business.employees) {
          const token = randomToken()
          await tx.putSession(await sha256(token), {
            businessId: business.business.id,
            employeeId: employee.id,
            expiresAt: new Date(now + 3_600_000).toISOString(),
          })
          cookies[employee.id] = 'tw_partner=' + token
        }
      }
    })
    return Response.json(cookies)
  }
}
