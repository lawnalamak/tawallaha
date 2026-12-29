import { useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import {
  ACCOUNT_TYPES,
  validEmail,
  type AccountType,
  type Attachment,
  type BusinessPatch,
  type CoverageArea,
  type WorkingDay,
} from '../../../../../shared/contracts/partner'
import { useApp, useWorkspace } from '../../app/context'
import { Badge, Button, Field, Notice } from '../../ui/core'
import { dataUrl, FileList, FilePicker } from '../../ui/files'

/** Local copy of part of the profile with one save action. */
function useForm<T>(initial: T) {
  const [value, set] = useState<T>(initial)
  return [value, set, (patch: Partial<T>) => set((v) => ({ ...v, ...patch }))] as const
}

function useSaveProfile() {
  const { act, busy } = useWorkspace()
  return { busy, save: (patch: BusinessPatch) => act({ type: 'update_business', patch }) }
}

export function Profile() {
  const { t, toast } = useApp()
  const { ws } = useWorkspace()
  const { busy, save } = useSaveProfile()
  const b = ws.business
  const [v, , patch] = useForm({
    type: b.type,
    name: b.name,
    description: b.description,
    logo: b.logo,
    contacts: b.contacts,
    shareNumberWithCustomers: b.shareNumberWithCustomers,
  })
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({})
  const contact = (key: keyof typeof v.contacts, value: string) =>
    patch({ contacts: { ...v.contacts, [key]: value } })
  function submit(e: FormEvent) {
    e.preventDefault()
    const found = {
      name: v.name.trim().length < 2 ? t.error.required : undefined,
      email: v.contacts.email && !validEmail(v.contacts.email) ? t.error.email : undefined,
    }
    setErrors(found)
    if (!found.name && !found.email) void save(v)
  }
  async function logo(file?: File) {
    if (!file) return
    if (file.size > 200 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type))
      return toast(t.business.logoTooBig, true)
    patch({ logo: await dataUrl(file) })
  }
  return (
    <form className="panel form" onSubmit={submit} noValidate>
      <div className="row">
        {v.logo && <img className="logo-preview" src={v.logo} alt="" />}
        <Field label={t.business.logo} hint={t.business.logoHint}>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void logo(e.target.files?.[0])}
          />
        </Field>
      </div>
      <Field label={t.auth.typeLabel}>
        <select value={v.type} onChange={(e) => patch({ type: e.target.value as AccountType })}>
          {ACCOUNT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t.auth[type]}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.auth.businessName} error={errors.name}>
        <input value={v.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} />
      </Field>
      <Field label={t.business.description}>
        <textarea
          value={v.description}
          maxLength={600}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </Field>
      <div className="grid2">
        <Field label={v.contacts.whatsapp ? t.business.whatsapp : t.business.whatsappNone}>
          <input className="ltr" value={v.contacts.whatsapp && `+${v.contacts.whatsapp}`} readOnly />
        </Field>
        <Field label={t.common.phone} optional>
          <input
            className="ltr"
            inputMode="tel"
            value={v.contacts.phone}
            maxLength={20}
            onChange={(e) => contact('phone', e.target.value)}
          />
        </Field>
        <Field label={t.common.email} error={errors.email} optional>
          <input
            className="ltr"
            type="email"
            value={v.contacts.email}
            maxLength={120}
            onChange={(e) => contact('email', e.target.value)}
          />
        </Field>
        <Field label={t.business.website} optional>
          <input
            className="ltr"
            value={v.contacts.website}
            maxLength={200}
            onChange={(e) => contact('website', e.target.value)}
          />
        </Field>
        <Field label={t.business.social} optional>
          <input
            className="ltr"
            value={v.contacts.social}
            maxLength={200}
            onChange={(e) => contact('social', e.target.value)}
          />
        </Field>
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={v.shareNumberWithCustomers}
          onChange={(e) => patch({ shareNumberWithCustomers: e.target.checked })}
        />
        <span>{t.business.shareNumber}</span>
      </label>
      <div>
        <Button type="submit" variant="primary" busy={busy}>
          {t.common.save}
        </Button>
      </div>
    </form>
  )
}

export function Coverage() {
  const { t } = useApp()
  const { ws } = useWorkspace()
  const { busy, save } = useSaveProfile()
  const [fields, setFields] = useState(ws.business.fields)
  const [field, setField] = useState('')
  const [areas, setAreas] = useState(() =>
    ws.business.coverage.map((a) => ({ city: a.city, districts: a.districts.join('، ') })),
  )
  const addField = () => {
    const name = field.trim()
    if (name && !fields.includes(name) && fields.length < 20) setFields([...fields, name.slice(0, 60)])
    setField('')
  }
  const coverage = (): CoverageArea[] =>
    areas
      .filter((a) => a.city.trim())
      .map((a) => ({
        city: a.city.trim(),
        districts: a.districts
          .split(/[,،]/)
          .map((d) => d.trim())
          .filter(Boolean),
      }))
  return (
    <div className="panel form">
      <Field label={t.business.fields} hint={t.business.fieldsHint}>
        <input
          value={field}
          maxLength={60}
          onChange={(e) => setField(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addField())}
        />
      </Field>
      <div>
        <Button compact onClick={addField}>
          <Plus size={15} aria-hidden />
          {t.business.addField}
        </Button>
      </div>
      <ul className="chips">
        {fields.map((name) => (
          <li key={name}>
            {name}
            <Button
              compact
              variant="ghost"
              aria-label={`${t.common.remove} ${name}`}
              onClick={() => setFields(fields.filter((x) => x !== name))}
            >
              <X size={14} aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {areas.map((area, i) => (
        <div className="grid2" key={i}>
          <Field label={t.business.areaCity}>
            <input
              value={area.city}
              maxLength={60}
              onChange={(e) =>
                setAreas(areas.map((a, j) => (j === i ? { ...a, city: e.target.value } : a)))
              }
            />
          </Field>
          <Field label={t.business.areaDistricts}>
            <input
              value={area.districts}
              onChange={(e) =>
                setAreas(areas.map((a, j) => (j === i ? { ...a, districts: e.target.value } : a)))
              }
            />
          </Field>
          <div>
            <Button compact variant="ghost" onClick={() => setAreas(areas.filter((_, j) => j !== i))}>
              {t.common.remove}
            </Button>
          </div>
        </div>
      ))}
      <div className="row between">
        <Button
          compact
          disabled={areas.length >= 20}
          onClick={() => setAreas([...areas, { city: '', districts: '' }])}
        >
          <Plus size={15} aria-hidden />
          {t.business.addCity}
        </Button>
        <Button
          variant="primary"
          busy={busy}
          onClick={() => void save({ fields, coverage: coverage() })}
        >
          {t.common.save}
        </Button>
      </div>
    </div>
  )
}

export function Hours() {
  const { t, f } = useApp()
  const { ws, act, busy, performs } = useWorkspace()
  // Time off is availability, which a server may not take even where it takes the profile.
  const takesOff = performs('save_time_off')
  const { save } = useSaveProfile()
  const [hours, setHours] = useState<WorkingDay[]>(ws.business.hours)
  const [off, setOff] = useState({ from: '', to: '', note: '' })
  const set = (day: number, patch: Partial<WorkingDay>) =>
    setHours(hours.map((h) => (h.day === day ? { ...h, ...patch } : h)))
  async function addOff(e: FormEvent) {
    e.preventDefault()
    if (!off.from || !off.to) return
    if (
      await act({ type: 'save_time_off', timeOff: { id: crypto.randomUUID(), ...off, branchId: null } })
    )
      setOff({ from: '', to: '', note: '' })
  }
  return (
    <>
      <section className="panel stack tight">
        {hours.map((h) => {
          const name = t.business[`day${h.day}` as 'day0']
          return (
            <div className="hours" key={h.day}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={h.open}
                  onChange={(e) => set(h.day, { open: e.target.checked })}
                />
                <span>{name}</span>
              </label>
              {h.open ? (
                <>
                  <input
                    type="time"
                    aria-label={`${name} ${t.common.from}`}
                    value={h.from}
                    onChange={(e) => e.target.value && set(h.day, { from: e.target.value })}
                  />
                  <input
                    type="time"
                    aria-label={`${name} ${t.common.to}`}
                    value={h.to}
                    onChange={(e) => e.target.value && set(h.day, { to: e.target.value })}
                  />
                </>
              ) : (
                <span className="muted">{t.business.closed}</span>
              )}
            </div>
          )
        })}
        <div>
          <Button variant="primary" busy={busy} onClick={() => void save({ hours })}>
            {t.common.save}
          </Button>
        </div>
      </section>
      {(takesOff || ws.timeOff.length > 0) && (
        <section className="panel stack">
          <h2>{t.business.timeOff}</h2>
          {ws.timeOff.length === 0 ? (
            <p className="muted">{t.business.noTimeOff}</p>
          ) : (
            <ul className="list">
              {ws.timeOff.map((item) => (
                <li key={item.id} className="row between">
                  <span>
                    {f.date(item.from)} – {f.date(item.to)}{' '}
                    {item.note && <span className="muted">{item.note}</span>}
                  </span>
                  {takesOff && (
                    <Button
                      compact
                      variant="ghost"
                      onClick={() => void act({ type: 'remove_time_off', id: item.id })}
                    >
                      {t.common.remove}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {takesOff && (
            <form className="grid2" onSubmit={addOff}>
              <Field label={t.common.from}>
                <input
                  type="date"
                  required
                  value={off.from}
                  onChange={(e) => setOff({ ...off, from: e.target.value })}
                />
              </Field>
              <Field label={t.common.to}>
                <input
                  type="date"
                  required
                  min={off.from}
                  value={off.to}
                  onChange={(e) => setOff({ ...off, to: e.target.value })}
                />
              </Field>
              <Field label={t.common.note} optional>
                <input
                  value={off.note}
                  maxLength={120}
                  onChange={(e) => setOff({ ...off, note: e.target.value })}
                />
              </Field>
              <div style={{ alignSelf: 'end' }}>
                <Button type="submit" busy={busy}>
                  {t.business.addTimeOff}
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
    </>
  )
}

export function Verification() {
  const { t } = useApp()
  const { ws, act, busy } = useWorkspace()
  const [files, setFiles] = useState<Attachment[]>([])
  const v = ws.business.verification
  return (
    <section className="panel stack">
      <div>
        <Badge tone={v.state === 'verified' ? 'good' : v.state === 'rejected' ? 'bad' : 'quiet'}>
          {t.business[`v_${v.state}`]}
        </Badge>
      </div>
      {v.note && <Notice tone="attention">{v.note}</Notice>}
      <p>{t.business.verifyBody}</p>
      <FileList files={v.documents} />
      {v.state !== 'verified' && v.state !== 'pending' && (
        <>
          <FilePicker
            files={files}
            onChange={setFiles}
            max={10}
            label={t.offer.attach}
            hint={t.offer.attachHint}
          />
          <div>
            <Button
              variant="primary"
              busy={busy}
              disabled={!files.length}
              onClick={async () =>
                (await act({ type: 'submit_verification', documents: files }, t.business.docsSent)) &&
                setFiles([])
              }
            >
              {t.business.submitDocs}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
