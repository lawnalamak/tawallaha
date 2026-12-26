/** Preview only: plays the customer's side so every state can be tried. */
import { useState } from 'react'
import { useApp, useData } from '../app/context'
import { navigate, useRoute } from '../app/router'
import type { CustomerEvent } from '../data/simulator/gateway'
import { Button, Sheet } from '../ui/core'

const ON_REQUEST: CustomerEvent[] = [
  'select_offer',
  'ask_discount',
  'choose_other',
  'accept_reschedule',
  'reject_reschedule',
  'confirm_done',
  'complain',
  'cancel',
  'expire',
]

export function SimulationBar() {
  const { t, simulator, toast } = useApp()
  const [open, setOpen] = useState(false)
  const [offline, setOffline] = useState(() => simulator?.offline ?? false)
  const [page, id] = useRoute().path
  if (!simulator) return null
  const requestId = page === 'requests' ? id : undefined

  function run(kind: CustomerEvent) {
    const made = simulator!.simulate(kind, requestId)
    setOpen(false)
    if (!made) return toast(t.sim.notApplicable, true)
    if (kind === 'new_request') navigate(`requests/${made}`)
  }

  return (
    <>
      <div className="banner">
        <span>{t.sim.banner}</span>
        <Button compact onClick={() => setOpen(true)}>
          {t.sim.controls}
        </Button>
      </div>
      {open && (
        <Sheet title={t.sim.controls} onClose={() => setOpen(false)}>
          <div className="stack">
            <Button variant="primary" onClick={() => run('new_request')}>
              {t.sim.new_request}
            </Button>
            {requestId && <AvailableEvents requestId={requestId} run={run} />}
            <div className="row">
              <Button
                onClick={() => {
                  simulator.offline = !offline
                  setOffline(!offline)
                  setOpen(false)
                  if (offline) simulator.reload()
                }}
              >
                {offline ? t.sim.online : t.sim.offline}
              </Button>
              <Button onClick={() => (simulator.generate(500), setOpen(false))}>{t.sim.load}</Button>
              <Button
                variant="danger"
                onClick={() => {
                  simulator.reset()
                  navigate('')
                  setOpen(false)
                }}
              >
                {t.sim.reset}
              </Button>
            </div>
          </div>
        </Sheet>
      )}
    </>
  )
}

function AvailableEvents({ requestId, run }: { requestId: string; run: (kind: CustomerEvent) => void }) {
  const { t } = useApp()
  const { data } = useData((g) => g.get(requestId), [requestId])
  if (!data) return null
  const applies: Record<CustomerEvent, boolean> = {
    new_request: false,
    select_offer: ['offered', 'negotiating'].includes(data.state),
    ask_discount: data.state === 'offered' && !data.discountRequest,
    choose_other: ['offered', 'negotiating'].includes(data.state),
    accept_reschedule: Boolean(data.appointment?.proposedStartsAt),
    reject_reschedule: Boolean(data.appointment?.proposedStartsAt),
    confirm_done: ['awaiting_customer', 'disputed'].includes(data.state),
    complain: data.state === 'awaiting_customer',
    cancel: !['completed', 'cancelled', 'expired', 'declined', 'closed'].includes(data.state),
    expire: ['new', 'open', 'offered', 'negotiating'].includes(data.state),
  }
  const list = ON_REQUEST.filter((kind) => applies[kind])
  if (!list.length) return null
  return (
    <div className="stack tight">
      <h3>{t.sim.forThis}</h3>
      <div className="row">
        {list.map((kind) => (
          <Button key={kind} onClick={() => run(kind)}>
            {t.sim[kind]}
          </Button>
        ))}
      </div>
    </div>
  )
}
