import { useState } from 'react'
import { useApp, useWorkspace } from '../app/context'
import { Button, Sheet } from '../ui/core'

/** The branches this employee works at, in words. */
export function useBranchLabel() {
  const { t } = useApp()
  const { ws, team, employeeId } = useWorkspace()
  const ids =
    team?.roster.find((person) => person.id === employeeId)?.branchIds ??
    ws.employees.find((person) => person.id === employeeId)?.branchIds ??
    []
  const names = ws.branches.filter((branch) => ids.includes(branch.id)).map((branch) => branch.name)
  return names.length ? names.join(t.common.listSeparator) : t.duty.allBranches
}

/** One's own availability. It is separate from the business pausing new requests. */
export function DutyBar() {
  const { t } = useApp()
  const { team, role, busy, move, has } = useWorkspace()
  const branch = useBranchLabel()
  const [asking, setAsking] = useState(false)
  if (!team || role === 'viewer' || !has('availability')) return null
  const on = team.available
  const set = (available: boolean) => move({ type: 'availability', available })
  return (
    <div className="duty" data-on={on}>
      <span className="duty-branch">{branch}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="duty-switch"
        disabled={busy}
        onClick={() => (on ? setAsking(true) : void set(true))}
      >
        <span className="duty-knob" aria-hidden />
        {on ? t.duty.on : t.duty.off}
      </button>
      {asking && (
        <Sheet title={t.duty.offTitle} onClose={() => setAsking(false)}>
          <div className="stack">
            <p>{t.duty.offBody}</p>
            <Button
              variant="primary"
              busy={busy}
              onClick={async () => {
                if (await set(false)) setAsking(false)
              }}
            >
              {t.duty.goOff}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  )
}
