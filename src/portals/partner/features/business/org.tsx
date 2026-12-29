import { useState, type FormEvent } from 'react'
import {
  ROLES,
  normalizePhone,
  type Branch,
  type Employee,
  type Role,
} from '../../../../../shared/contracts/partner'
import { useApp, useWorkspace } from '../../app/context'
import { GRANTS } from '../../domain/permissions'
import type { Dictionary } from '../../i18n'
import { Badge, Button, Field, Sheet } from '../../ui/core'

export function Branches() {
  const { t } = useApp()
  const { ws, act, busy } = useWorkspace()
  const [editing, setEditing] = useState<Branch | null>(null)
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    const b = editing!
    if (b.name.trim().length < 2 || !b.city.trim()) return setError(t.error.required)
    if (await act({ type: 'save_branch', branch: { ...b, id: b.id || crypto.randomUUID() } }))
      setEditing(null)
  }
  const set = (patch: Partial<Branch>) => setEditing((b) => b && { ...b, ...patch })
  return (
    <section className="panel stack">
      {ws.branches.length === 0 ? (
        <p className="muted">{t.business.noBranches}</p>
      ) : (
        <ul className="list">
          {ws.branches.map((b) => (
            <li key={b.id} className="row between">
              <span>
                <strong>{b.name}</strong>{' '}
                {!b.active && <Badge tone="quiet">{t.business.inactive}</Badge>}
                <span className="muted small" style={{ display: 'block' }}>
                  {b.city} {b.district}
                </span>
              </span>
              <span className="row">
                <Button compact onClick={() => (setError(''), setEditing(b))}>
                  {t.common.edit}
                </Button>
                <Button
                  compact
                  variant="ghost"
                  onClick={() => void act({ type: 'remove_branch', id: b.id })}
                >
                  {t.common.remove}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          variant="primary"
          onClick={() => (
            setError(''),
            setEditing({ id: '', name: '', city: '', district: '', phone: '', active: true })
          )}
        >
          {t.business.addBranch}
        </Button>
      </div>
      {editing && (
        <Sheet
          title={editing.id ? t.common.edit : t.business.addBranch}
          onClose={() => setEditing(null)}
        >
          <form className="form" onSubmit={submit} noValidate>
            <Field label={t.business.branchName} error={error}>
              <input
                value={editing.name}
                maxLength={60}
                onChange={(e) => set({ name: e.target.value })}
              />
            </Field>
            <div className="grid2">
              <Field label={t.common.city}>
                <input
                  value={editing.city}
                  maxLength={60}
                  onChange={(e) => set({ city: e.target.value })}
                />
              </Field>
              <Field label={t.common.district} optional>
                <input
                  value={editing.district}
                  maxLength={60}
                  onChange={(e) => set({ district: e.target.value })}
                />
              </Field>
              <Field label={t.common.phone} optional>
                <input
                  className="ltr"
                  inputMode="tel"
                  value={editing.phone}
                  maxLength={20}
                  onChange={(e) => set({ phone: e.target.value })}
                />
              </Field>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => set({ active: e.target.checked })}
              />
              <span>{t.business.active}</span>
            </label>
            <Button type="submit" variant="primary" busy={busy}>
              {t.common.save}
            </Button>
          </form>
        </Sheet>
      )}
    </section>
  )
}

export const permissionLabel = (t: Dictionary, p: string) =>
  t.business[`p_${p.replace('.', '_')}` as keyof Dictionary['business']]

export function Team() {
  const { t } = useApp()
  const { ws, act, busy, employeeId } = useWorkspace()
  const [editing, setEditing] = useState<Employee | null>(null)
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({})
  const set = (patch: Partial<Employee>) => setEditing((e) => e && { ...e, ...patch })
  const open = (e: Employee) => (setErrors({}), setEditing(e))
  const original = ws.employees.find((e) => e.id === editing?.id)
  const owner = original?.role === 'owner'
  const invited = !original || original.state === 'invited'
  async function submit(e: FormEvent) {
    e.preventDefault()
    const person = editing!
    // An owner who registered by email has no number; editing them must not ask for one.
    const keepsNone = !person.phone && ws.employees.find((x) => x.id === person.id)?.phone === ''
    const found = {
      name: person.name.trim().length < 2 ? t.error.required : undefined,
      phone: !keepsNone && !normalizePhone(person.phone) ? t.error.phone : undefined,
    }
    setErrors(found)
    if (found.name || found.phone) return
    if (
      await act({ type: 'save_employee', employee: { ...person, id: person.id || crypto.randomUUID() } })
    )
      setEditing(null)
  }
  return (
    <section className="panel stack">
      <ul className="list">
        {ws.employees.map((e) => (
          <li key={e.id} className="row between">
            <span>
              <strong>{e.name}</strong> <Badge>{t.role[e.role]}</Badge>{' '}
              {e.state !== 'active' && (
                <Badge tone="quiet">
                  {e.state === 'invited' ? t.business.invited : t.business.disabled}
                </Badge>
              )}
              <span className="muted small" style={{ display: 'block' }}>
                {t.business.can}: {GRANTS[e.role].map((p) => permissionLabel(t, p)).join('، ')}
              </span>
            </span>
            <span className="row">
              <Button compact onClick={() => open(e)}>
                {t.common.edit}
              </Button>
              {e.role !== 'owner' && e.id !== employeeId && (
                <Button
                  compact
                  variant="ghost"
                  onClick={() => void act({ type: 'remove_employee', id: e.id })}
                >
                  {t.common.remove}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <div>
        <Button
          variant="primary"
          onClick={() =>
            open({ id: '', name: '', phone: '', role: 'agent', branchIds: [], state: 'invited' })
          }
        >
          {t.business.addEmployee}
        </Button>
      </div>
      {editing && (
        <Sheet
          title={editing.id ? t.common.edit : t.business.addEmployee}
          onClose={() => setEditing(null)}
        >
          <form className="form" onSubmit={submit} noValidate>
            <Field label={t.common.name} error={errors.name}>
              <input
                value={editing.name}
                maxLength={60}
                onChange={(e) => set({ name: e.target.value })}
              />
            </Field>
            <Field label={t.common.phone} error={errors.phone}>
              <input
                className="ltr"
                inputMode="tel"
                value={editing.phone}
                readOnly={!invited || owner}
                maxLength={20}
                onChange={(e) => set({ phone: e.target.value })}
              />
            </Field>
            <Field label={t.business.role}>
              <select disabled={owner} value={editing.role} onChange={(e) => set({ role: e.target.value as Role })}>
                {ROLES.filter((r) => (owner ? r === 'owner' : r !== 'owner')).map((r) => (
                  <option key={r} value={r}>
                    {t.role[r]}
                  </option>
                ))}
              </select>
            </Field>
            <p className="muted small">
              {t.business.can}: {GRANTS[editing.role].map((p) => permissionLabel(t, p)).join('، ')}
            </p>
            {!owner && ws.branches.length > 0 && (
              <fieldset className="field">
                <legend>{t.business.employeeBranches}</legend>
                {ws.branches.map((b) => (
                  <label className="check" key={b.id}>
                    <input
                      type="checkbox"
                      checked={editing.branchIds.includes(b.id)}
                      onChange={(e) =>
                        set({
                          branchIds: e.target.checked
                            ? [...editing.branchIds, b.id]
                            : editing.branchIds.filter((x) => x !== b.id),
                        })
                      }
                    />
                    <span>{b.name}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {(invited || (original?.state === 'disabled' && editing.state === 'active')) && (
              <p className="muted small">{t.business.inviteHelp}</p>
            )}
            {!owner && !invited && editing.id !== employeeId && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={editing.state === 'disabled'}
                  onChange={(e) => set({ state: e.target.checked ? 'disabled' : 'active' })}
                />
                <span>{t.business.disabled}</span>
              </label>
            )}
            <Button type="submit" variant="primary" busy={busy}>
              {t.common.save}
            </Button>
          </form>
        </Sheet>
      )}
    </section>
  )
}
