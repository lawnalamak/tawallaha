import type { PartnerRequest } from '../../../../../shared/contracts/partner'
import type { WorkItem } from '../../../../../shared/contracts/partner/dispatch'
import { useApp, useWorkspace } from '../../app/context'
import { href } from '../../app/router'
import { allows } from '../../domain/permissions'
import { taskActions } from '../../domain/tasks'
import { Badge, Button } from '../../ui/core'

export function TaskRow({ item, request: r }: { item: WorkItem; request: PartnerRequest }) {
  const { t, f } = useApp()
  const { employeeId, role, server, busy, move } = useWorkspace()
  const claimable = taskActions(item, { id: employeeId, role }, server.capabilities).includes('claim')
  const when = r.appointment
    ? f.dateTime(r.appointment.startsAt)
    : ['new', 'open'].includes(r.state) && allows(role, 'offers.write')
      ? `${t.detail.deadline} ${f.relative(r.respondBy)}`
      : null
  const where = [r.area.city, r.area.district].filter(Boolean).join(t.common.listSeparator)
  return (
    <li data-progress={item.progress}>
      <a href={href(`requests/${r.id}`)}>
        <strong>{r.title}</strong>
        <span className="muted small">{[where, when].filter(Boolean).join(t.common.listSeparator)}</span>
      </a>
      {claimable ? (
        <Button
          compact
          variant="primary"
          busy={busy}
          onClick={() =>
            void move(
              { type: 'claim', requestId: item.requestId, expectedRevision: item.revision },
              t.tasks.claimed,
            )
          }
        >
          {t.tasks.claim}
        </Button>
      ) : (
        <Badge tone={item.progress === 'unassigned' ? 'attention' : undefined}>
          {t.tasks.progress[item.progress]}
        </Badge>
      )}
    </li>
  )
}
