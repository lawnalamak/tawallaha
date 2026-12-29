import { useState, type FormEvent } from 'react'
import type { WorkItem } from '../../../../../shared/contracts/partner/dispatch'
import { useApp, useWorkspace } from '../../app/context'
import { Button, Field, Sheet } from '../../ui/core'

export function AssignSheet({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { t } = useApp()
  const { ws, team, busy, move } = useWorkspace()
  const [personId, setPersonId] = useState(item.employeeId ?? '')
  const [branchId, setBranchId] = useState(item.branchId ?? '')
  const people = team!.roster.filter((p) => p.role !== 'viewer')
  const person = people.find((p) => p.id === personId)
  // Only the branches the chosen person works at.
  const branches = ws.branches.filter(
    (b) => !person?.branchIds.length || person.branchIds.includes(b.id),
  )
  const branch = branches.some((b) => b.id === branchId) ? branchId : ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    const done = await move(
      {
        type: 'assign',
        requestId: item.requestId,
        expectedRevision: item.revision,
        employeeId: personId,
        branchId: branch || null,
      },
      t.tasks.assigned,
    )
    if (done) onClose()
  }
  return (
    <Sheet title={item.employeeId ? t.tasks.reassign : t.tasks.assign} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label={t.tasks.employee}>
          <select value={personId} required onChange={(e) => setPersonId(e.target.value)}>
            <option value="" disabled />
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {t.role[p.role]}
                {!p.available && ` (${t.tasks.offDuty})`}
              </option>
            ))}
          </select>
        </Field>
        {ws.branches.length > 0 && (
          <Field label={t.tasks.branch}>
            <select value={branch} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">{t.tasks.noBranch}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Button type="submit" variant="primary" busy={busy} disabled={!personId}>
          {t.tasks.assign}
        </Button>
      </form>
    </Sheet>
  )
}
