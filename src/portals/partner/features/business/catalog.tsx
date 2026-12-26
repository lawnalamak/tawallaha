import { useState, type FormEvent } from 'react'
import {
  CURRENCIES,
  toLatinDigits,
  type Currency,
  type Service,
} from '../../../../../shared/contracts/partner'
import { useApp, useWorkspace } from '../../app/context'
import { parseCatalog } from '../../domain/catalog'
import { fill } from '../../i18n'
import { Badge, Button, Field, Sheet } from '../../ui/core'

const blank = (): Service => ({
  id: '',
  name: '',
  unit: '',
  price: 0,
  minPrice: 0,
  currency: 'SAR',
  active: true,
})

export function Services() {
  const { t, f } = useApp()
  const { ws, act, busy, can } = useWorkspace()
  const [editing, setEditing] = useState<Service | null>(null)
  return (
    <>
      <section className="panel stack">
        {ws.services.length === 0 ? (
          <p className="muted">{t.business.noServices}</p>
        ) : (
          <ul className="list">
            {ws.services.map((s) => (
              <li key={s.id} className="row between">
                <span>
                  <strong>{s.name}</strong>{' '}
                  {!s.active && <Badge tone="quiet">{t.business.inactive}</Badge>}
                  <span className="small muted" style={{ display: 'block' }}>
                    {f.money(s.price, s.currency)} {s.unit}
                    {can('catalog.write') &&
                      ` · ${t.business.minPrice}: ${f.money(s.minPrice, s.currency)}`}
                  </span>
                </span>
                <span className="row">
                  <Button compact onClick={() => setEditing(s)}>
                    {t.common.edit}
                  </Button>
                  <Button
                    compact
                    variant="ghost"
                    onClick={() => void act({ type: 'remove_service', id: s.id })}
                  >
                    {t.common.remove}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button variant="primary" onClick={() => setEditing(blank())}>
            {t.business.addService}
          </Button>
        </div>
      </section>
      <Import />
      {editing && (
        <ServiceSheet
          service={editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (service) => (await act({ type: 'save_service', service })) && setEditing(null)}
        />
      )}
    </>
  )
}

function ServiceSheet({
  service,
  busy,
  onClose,
  onSave,
}: {
  service: Service
  busy: boolean
  onClose: () => void
  onSave: (s: Service) => void
}) {
  const { t } = useApp()
  const [v, setV] = useState({
    ...service,
    price: service.price ? String(service.price) : '',
    minPrice: service.minPrice ? String(service.minPrice) : '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const num = (s: string) => Number(toLatinDigits(s).replace('٫', '.') || NaN)
  function submit(e: FormEvent) {
    e.preventDefault()
    const price = num(v.price)
    const minPrice = v.minPrice ? num(v.minPrice) : price
    const found: Record<string, string> = {}
    if (v.name.trim().length < 2) found.name = t.error.required
    if (!(price > 0) || price > 9_999_999) found.price = t.error.invalid
    if (!(minPrice > 0) || minPrice > price) found.minPrice = t.error.min_price
    setErrors(found)
    if (!Object.keys(found).length)
      onSave({ ...v, id: v.id || crypto.randomUUID(), name: v.name.trim(), price, minPrice })
  }
  return (
    <Sheet title={service.id ? t.common.edit : t.business.addService} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label={t.business.serviceName} error={errors.name}>
          <input value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        <div className="grid2">
          <Field label={t.business.price} error={errors.price}>
            <input
              className="ltr"
              inputMode="decimal"
              value={v.price}
              onChange={(e) => setV({ ...v, price: e.target.value })}
            />
          </Field>
          <Field label={t.business.minPrice} hint={t.business.minPriceHint} error={errors.minPrice}>
            <input
              className="ltr"
              inputMode="decimal"
              value={v.minPrice}
              onChange={(e) => setV({ ...v, minPrice: e.target.value })}
            />
          </Field>
          <Field label={t.business.unit} optional>
            <input
              value={v.unit}
              maxLength={30}
              onChange={(e) => setV({ ...v, unit: e.target.value })}
            />
          </Field>
          <Field label={t.offer.currency}>
            <select
              value={v.currency}
              onChange={(e) => setV({ ...v, currency: e.target.value as Currency })}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={v.active}
            onChange={(e) => setV({ ...v, active: e.target.checked })}
          />
          <span>{t.business.active}</span>
        </label>
        <Button type="submit" variant="primary" busy={busy}>
          {t.common.save}
        </Button>
      </form>
    </Sheet>
  )
}

function Import() {
  const { t, toast } = useApp()
  const { act, busy } = useWorkspace()
  const [text, setText] = useState('')
  const { rows, errors } = parseCatalog(text)
  async function file(f?: File) {
    if (!f) return
    if (f.size > 200 * 1024) return toast(t.error.file_size, true)
    setText(await f.text())
  }
  return (
    <section className="panel form">
      <h2>{t.business.importTitle}</h2>
      <Field label={t.business.importHint}>
        <textarea value={text} dir="auto" maxLength={50_000} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label={t.business.importFile}>
        <input
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={(e) => void file(e.target.files?.[0])}
        />
      </Field>
      {errors.length > 0 && (
        <p className="small urgent-time">
          {fill(t.business.importErrors, { n: errors.slice(0, 10).join(', ') })}
        </p>
      )}
      <div>
        <Button
          variant="primary"
          busy={busy}
          disabled={!rows.length}
          onClick={async () => {
            const services = rows.map((r) => ({ ...r, id: crypto.randomUUID(), active: true }))
            if (await act({ type: 'import_services', services })) setText('')
          }}
        >
          {fill(t.business.importRows, { n: rows.length })}
        </Button>
      </div>
    </section>
  )
}
