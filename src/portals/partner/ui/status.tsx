import type { PartnerRequest, RequestState } from '../../../../shared/contracts/partner'
import { useApp } from '../app/context'
import { STAGES, stageIndex } from '../domain/machine'
import { Badge } from './core'

const tone: Partial<Record<RequestState, 'attention' | 'good' | 'bad' | 'quiet'>> = {
  new: 'attention',
  open: 'attention',
  negotiating: 'attention',
  awaiting_approval: 'attention',
  completed: 'good',
  disputed: 'bad',
  cancelled: 'quiet',
  declined: 'quiet',
  expired: 'quiet',
  closed: 'quiet',
}
export function StateBadge({ state }: { state: RequestState }) {
  const { t } = useApp()
  return <Badge tone={tone[state]}>{t.state[state]}</Badge>
}

export function Rail({ request }: { request: PartnerRequest }) {
  const { t } = useApp()
  const current = stageIndex(request.state)
  if (current < 0) return null
  return (
    <ol className="rail">
      {STAGES.map((stage, i) => {
        const done = i < current || request.state === 'completed'
        return (
          <li
            key={stage}
            data-state={done ? 'done' : i === current ? 'now' : 'todo'}
            aria-current={i === current && !done ? 'step' : undefined}
          >
            {t.stage[stage]}
          </li>
        )
      })}
    </ol>
  )
}
