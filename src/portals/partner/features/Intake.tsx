/** Why there are no requests when it is not simply that none arrived, and how to look again. */
import { PowerOff } from 'lucide-react'
import type { Intake } from '../../../../shared/contracts/partner'
import { useApp } from '../app/context'
import { Button } from '../ui/core'

export function IntakePanel({ state, retry }: { state: Intake; retry: () => void }) {
  const { t } = useApp()
  return (
    <section className="panel empty">
      <PowerOff aria-hidden />
      <h2>{t.intake.offTitle}</h2>
      <p>{state === 'off' ? t.intake.offBody : t.intake.inactiveBody}</p>
      <Button onClick={retry}>{t.intake.check}</Button>
    </section>
  )
}
