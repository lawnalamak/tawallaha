import { useState } from 'react'
import type { PartnerRequest } from '../../../../../shared/contracts/partner'
import type { WorkItem } from '../../../../../shared/contracts/partner/dispatch'
import { useApp, useWorkspace } from '../../app/context'
import { replace } from '../../app/router'
import { taskActions } from '../../domain/tasks'
import { Badge, Button, Sheet } from '../../ui/core'
import { AssignSheet } from './AssignSheet'

/** Who is handling the request, and what this employee may do about it. */
export function Holder({ request: r }: { request: PartnerRequest }) {
  const { team } = useWorkspace()
  const item = team?.items.find((i) => i.requestId === r.id)
  return item && item.progress !== 'closed' ? <Panel item={item} /> : null
}

function Panel({ item }: { item: WorkItem }) {
  const { t } = useApp()
  const { team, employeeId, role, server, busy, move } = useWorkspace()
  const [sheet, setSheet] = useState<'assign' | 'release' | null>(null)
  const actions = taskActions(item, { id: employeeId, role }, server.capabilities)
  const holder = team!.roster.find((p) => p.id === item.employeeId)
  const target = { requestId: item.requestId, expectedRevision: item.revision }
  const who = !item.employeeId
    ? t.tasks.free
    : item.employeeId === employeeId
      ? t.tasks.claimed
      : (holder?.name ?? t.tasks.colleague)
  const step = (type: 'claim' | 'en_route' | 'arrived', label: string, done: string) =>
    actions.includes(type) && (
      <Button variant="primary" busy={busy} onClick={() => void move({ type, ...target }, done)}>
        {label}
      </Button>
    )
  return (
    <section className="panel stack tight holder" aria-labelledby="holder">
      <h2 id="holder">{t.tasks.panel}</h2>
      <p className="row between">
        <strong>{who}</strong>
        {item.employeeId && <Badge>{t.tasks.progress[item.progress]}</Badge>}
      </p>
      {actions.length > 0 && (
        <div className="row">
          {step('claim', t.tasks.claim, t.tasks.claimed)}
          {step('en_route', t.tasks.enRoute, t.tasks.progress.en_route)}
          {step('arrived', t.tasks.arrived, t.tasks.progress.arrived)}
          {actions.includes('assign') && (
            <Button onClick={() => setSheet('assign')}>
              {item.employeeId ? t.tasks.reassign : t.tasks.assign}
            </Button>
          )}
          {actions.includes('release') && (
            <Button variant="ghost" onClick={() => setSheet('release')}>
              {t.tasks.release}
            </Button>
          )}
        </div>
      )}
      {sheet === 'assign' && <AssignSheet item={item} onClose={() => setSheet(null)} />}
      {sheet === 'release' && (
        <Sheet title={t.tasks.release} onClose={() => setSheet(null)}>
          <div className="stack">
            <p>{t.tasks.releaseBody}</p>
            <Button
              variant="primary"
              busy={busy}
              onClick={async () => {
                const here = location.hash
                const result = await move({ type: 'release', ...target })
                if (!result) return
                setSheet(null)
                // A technician cannot read the released request, even via the Back button.
                if (role === 'technician' && location.hash === here) replace('tasks')
              }}
            >
              {t.tasks.release}
            </Button>
          </div>
        </Sheet>
      )}
    </section>
  )
}
