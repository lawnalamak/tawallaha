/**
 * A stand-in for a switchboard that keeps the rules of shared/contracts/partner/switchboard.ts, in
 * memory. Tests only: there is no switchboard, and this is not one.
 */
import type {
  SwitchboardApply,
  SwitchboardRefusal,
  SwitchboardRequest,
} from '../../shared/contracts/partner/switchboard'

const HOUR = 3_600_000
const hex = () => crypto.randomUUID().replaceAll('-', '')

type Row = Omit<SwitchboardRequest, 'offerRevision'> & {
  writes: Map<string, string>
  /** Changes of this partner's offer: 0 before any, one more with each write that lands. */
  revision: number
}

export function switchboardStandIn(now: () => number = Date.now) {
  const rows = new Map<string, Row>()
  const row = (id: string) => rows.get(id)!

  const refuse = (error: SwitchboardRefusal) =>
    Response.json({ error }, { status: error === 'not_found' ? 404 : 409 })
  const shown = ({ writes, revision, ...request }: Row, asked: boolean): SwitchboardRequest => ({
    ...request,
    ...(asked ? { offerRevision: revision } : {}),
    ...(standIn.leak ?? {}),
  })

  function apply(target: Row, sent: SwitchboardApply): Response | 'applied' | 'replayed' {
    const print = JSON.stringify([
      sent.command,
      sent.command === 'withdraw_offer' ? sent.reason : sent.offer,
    ])
    const earlier = target.writes.get(sent.key)
    if (earlier !== undefined) return earlier === print ? 'replayed' : refuse('conflict')
    if (target.status === 'cancelled') return refuse('cancelled')
    if (target.status === 'closed') return refuse('conflict')
    const { expectedOfferRevision } = sent
    if (expectedOfferRevision !== undefined && expectedOfferRevision !== target.revision)
      return refuse('offer_changed')
    const standing = target.offer && !target.offer.withdrawn ? target.offer : null
    if (sent.command === 'send_offer' && standing) return refuse('existing_offer')
    if (sent.command !== 'send_offer' && !standing) return refuse('conflict')
    if (sent.command === 'withdraw_offer') target.offer = { ...standing!, withdrawn: true }
    else
      target.offer = {
        ...sent.offer,
        key: sent.key,
        sentAt: now(),
        withdrawn: false,
        ...(standing ? { previousPrice: standing.price } : {}),
      }
    if (sent.command === 'revise_offer') target.discountRequested = false
    target.revision++
    target.writes.set(sent.key, print)
    standIn.writes++
    return 'applied'
  }

  const standIn = {
    /** From before it counted offer changes: a body naming the count is not one it knows. */
    old: false,
    /** Fail every call. */
    down: false,
    /** Receiving is not turned on for whoever asks. */
    inactive: false,
    /** Write, then lose the answer. */
    loseReply: false,
    /** Answers with every partner's requests: a switchboard that mixes partners up. */
    misroute: false,
    /** Adds these to every request it returns: a switchboard that says too much. */
    leak: null as null | Record<string, unknown>,
    /** Runs between the portal's read and the write. */
    beforeApply: null as null | ((id: string) => void),
    writes: 0,
    /** Refuses the next write with this, whatever it says. */
    refuseNext: null as null | SwitchboardRefusal,
    /** Every body received, as sent. */
    asked: [] as string[],

    link(partnerId: string, summary = 'صيانة مكيف سبليت في الرياض') {
      const id = `rq_${hex().slice(0, 20)}`
      rows.set(id, {
        id,
        partnerId,
        reference: hex().slice(0, 8),
        receivedAt: now() - HOUR,
        expiresAt: now() + 5 * HOUR,
        language: 'ar',
        summary,
        status: 'open',
        discountRequested: false,
        offer: null,
        writes: new Map(),
        revision: 0,
      })
      return id
    },
    cancel: (id: string) => void (row(id).status = 'cancelled'),
    close: (id: string) => void (row(id).status = 'closed'),
    askDiscount: (id: string) => void (row(id).discountRequested = true),
    offerOf: (id: string) => row(id).offer,
    /** The offer is changed some other way than through the portal, such as by staff. */
    takeElsewhere(id: string, price: number) {
      const target = row(id)
      const was = target.offer
      target.offer = {
        kind: 'total',
        currency: 'SAR',
        startsAt: now() + 24 * HOUR,
        validUntil: now() + 24 * HOUR,
        ...was,
        key: null,
        price,
        sentAt: now(),
        withdrawn: false,
        ...(was ? { previousPrice: was.price } : {}),
      }
      target.revision++
    },

    async handle(request: Request): Promise<Response> {
      if (standIn.down) throw Error('the switchboard is down')
      const route = new URL(request.url).pathname
      const text = await request.text()
      standIn.asked.push(text)
      const body = JSON.parse(text) as SwitchboardApply
      const named = 'includeOfferRevision' in body || 'expectedOfferRevision' in body
      if (standIn.old && named) return Response.json({ error: 'invalid' }, { status: 400 })
      const asked = body.includeOfferRevision === true || body.expectedOfferRevision !== undefined
      const { partnerId } = body.partner
      const theirs = (r: Row) => standIn.misroute || r.partnerId === partnerId
      if (standIn.inactive) {
        if (route === '/v1/requests/list') return Response.json({ requests: [], active: false })
        return refuse(route === '/v1/requests/get' ? 'not_found' : 'forbidden')
      }
      if (route === '/v1/requests/list')
        return Response.json({
          requests: [...rows.values()].filter(theirs).map((r) => shown(r, asked)),
        })
      let target = rows.get(body.id)
      if (!target || !theirs(target)) return refuse('not_found')
      if (route === '/v1/requests/get') return Response.json({ request: shown(target, asked) })
      standIn.beforeApply?.(target.id)
      // It may have been rolled back since the read: the write meets the older one.
      if (standIn.old && named) return Response.json({ error: 'invalid' }, { status: 400 })
      target = row(body.id)
      if (standIn.refuseNext) {
        const refused = standIn.refuseNext
        standIn.refuseNext = null
        return refuse(refused)
      }
      const outcome = apply(target, body)
      if (outcome instanceof Response) return outcome
      if (standIn.loseReply) throw Error('the answer was lost')
      return Response.json({ outcome, request: shown(target, asked) })
    },

    /** As the Service Binding the portal is given. */
    fetch: (url: string, init: RequestInit) => standIn.handle(new Request(url, init)),
  }
  return standIn
}
