import { useEffect, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import {
  PartnerError,
  CURRENCIES,
  keepSeen,
  offerMoved,
  offerInput,
  toLatinDigits,
  type Attachment,
  type Currency,
  type OfferInput,
  type PartnerRequest,
} from '../../../../../shared/contracts/partner'
import { useApp, useData, useWorkspace } from '../../app/context'
import { href, navigate, useRoute } from '../../app/router'
import { activeOffer, can, offerTotal } from '../../domain/machine'
import { fromLocalInput, toLocalInput } from '../../domain/time'
import { fill } from '../../i18n'
import { Button, Empty, Field, Loaded, Notice, PageHead } from '../../ui/core'
import { FileList, FilePicker } from '../../ui/files'
import {
  ChangedOffer,
  draftKey,
  Unconfirmed,
  UnverifiedOffer,
  useOfferNow,
  useOfferSend,
} from './useOfferSend'
import { SIMULATOR } from '../../app/mode'
import { NotAvailable } from '../NotAvailable'

export function OfferPage({ id }: { id: string }) {
  const { data, error, retry } = useData((g) => g.get(id), [id])
  if (error instanceof PartnerError && error.code === 'not_found') return <NotAvailable />
  return (
    <Loaded data={data} error={error} retry={retry}>
      {(r) => <OfferScreen request={r} recheck={retry} />}
    </Loaded>
  )
}

function OfferScreen({
  request: r,
  recheck,
}: {
  request: PartnerRequest
  recheck: () => Promise<void>
}) {
  const { t } = useApp()
  const { can: permitted } = useWorkspace()
  const offer = useOfferSend(r, recheck)
  const now = useOfferNow()
  if (!permitted('offers.write') || !(offer.pending || can(r, 'send_offer') || can(r, 'revise_offer')))
    return (
      <Empty
        action={
          <a className="btn" href={href(`requests/${r.id}`)}>
            {t.common.back}
          </a>
        }
      >
        {t.error.conflict}
        {r.offers.length > 0 && ` ${now(r.offers)}`}
      </Empty>
    )
  if (offer.pending)
    return (
      <div className="page">
        <PageHead title={r.title} back={href(`requests/${r.id}`)}>
          <bdi className="muted">{r.reference}</bdi>
        </PageHead>
        <Unconfirmed offer={offer} onSent={() => navigate(`requests/${r.id}`)} />
      </div>
    )
  return <OfferForm request={r} offer={offer} />
}

type Values = {
  form: 'quick' | 'detailed'
  kind: 'total' | 'visit'
  price: string
  currency: Currency
  extras: { label: string; amount: string }[]
  start: string
  duration: string
  terms: string
  warranty: string
  validHours: number
  note: string
  attachments: Attachment[]
}

/** A draft keeps the mark of the offer it was written over. */
type Draft = Partial<Values> & { seen?: string }

const draftStore = (key: string) => ({
  read(): Draft | null {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      return null
    }
  },
  write(values: Draft) {
    try {
      localStorage.setItem(key, JSON.stringify(values))
    } catch {
      /* the draft is a convenience */
    }
  },
  clear() {
    try {
      localStorage.removeItem(key)
    } catch {
      /* nothing to clear */
    }
  },
})

const DEFAULT_MINUTES = 60

const toNumber = (v: string) => Number(toLatinDigits(v).replace('٫', '.').trim() || NaN)

function OfferForm({
  request: r,
  offer: sending,
}: {
  request: PartnerRequest
  offer: ReturnType<typeof useOfferSend>
}) {
  const { t, f } = useApp()
  const { ws, employeeId } = useWorkspace()
  const { query } = useRoute()
  const current = activeOffer(r)
  const draft = draftStore(draftKey(ws.business.id, employeeId, r.id))
  const { busy } = sending
  const blank = (): Values => ({
    form: current?.form ?? 'quick',
    kind: current?.kind ?? 'total',
    price: query.get('price') ?? '',
    currency: current?.currency ?? 'SAR',
    extras: current?.extras.map((x) => ({ label: x.label, amount: String(x.amount) })) ?? [],
    start: toLocalInput(
      current?.startsAt
        ? Math.max(Date.parse(current.startsAt), Date.now() + 3_600_000)
        : Date.now() + 24 * 3_600_000,
    ),
    duration: String(current?.durationMinutes ?? DEFAULT_MINUTES),
    terms: current?.terms ?? '',
    warranty: current?.warranty ?? '',
    validHours: 24,
    note: '',
    attachments: current?.attachments ?? [],
  })
  const [saved] = useState(() => draft.read())
  const { mark } = sending
  const [seen, setSeen] = useState(() => saved?.seen ?? mark)
  // Not while our own write is on its way: the record moving then is that very offer arriving.
  // TA-21: a count gone from the record comes before any review, which could not be checked either.
  const lost = !busy && sending.unverifiable(seen)
  const moved = !busy && !lost && offerMoved(seen, r)
  const [values, setValues] = useState<Values>(() => ({
    ...blank(),
    ...saved,
    ...(query.get('price') ? { price: query.get('price')! } : {}),
  }))
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState<OfferInput | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setDirty(true)
    setValues((v) => ({ ...v, [key]: value }))
  }
  useEffect(() => {
    if (dirty) draft.write({ ...values, seen })
  }, [values, dirty, seen])
  // A count shown after the draft was begun is one the draft has seen, and keeps.
  useEffect(() => {
    setSeen((was) => keepSeen(was, mark))
    const kept = draft.read()
    if (kept?.seen && keepSeen(kept.seen, mark) !== kept.seen)
      draft.write({ ...kept, seen: keepSeen(kept.seen, mark) })
  }, [mark])
  // A preview made over an offer that has since changed, or cannot be checked, is not one to send.
  useEffect(() => {
    if (moved || lost) setPreview(null)
  }, [moved, lost])

  const detailed = values.form === 'detailed'
  const negotiating = r.state === 'negotiating' && current

  function build(): OfferInput | null {
    const found: Record<string, string> = {}
    const price = toNumber(values.price)
    if (!(price > 0) || !offerInput.shape.price.safeParse(price).success) found.price = t.error.invalid
    else if (negotiating && price >= current.price)
      found.price = fill(t.offer.mustLower, { price: f.money(current.price, current.currency) })
    const startsAt = fromLocalInput(values.start)
    if (Date.parse(startsAt) <= Date.now()) found.start = t.error.start_time
    // Only the simulator's customer is told how long it takes. Live, the box is not shown and
    // the contract's field carries its default, which the record drops.
    const duration = SIMULATOR ? toNumber(values.duration) : DEFAULT_MINUTES
    if (!offerInput.shape.durationMinutes.safeParse(duration).success) found.duration = t.error.invalid
    const extras = detailed ? values.extras.filter((x) => x.label.trim() || x.amount) : []
    const parsedExtras = extras.map((x) => ({ label: x.label.trim(), amount: toNumber(x.amount) }))
    if (!offerInput.shape.extras.safeParse(parsedExtras).success) found.extras = t.error.invalid
    setErrors(found)
    if (Object.keys(found).length) return null
    return {
      form: values.form,
      kind: negotiating ? current.kind : values.kind,
      price,
      currency: negotiating ? current.currency : values.currency,
      extras: parsedExtras,
      startsAt,
      durationMinutes: duration,
      terms: detailed ? values.terms.trim() : '',
      warranty: detailed ? values.warranty.trim() : '',
      validUntil: new Date(
        Math.min(Date.parse(r.respondBy), Date.now() + values.validHours * 3_600_000),
      ).toISOString(),
      note: values.note.trim(),
      attachments: SIMULATOR && detailed ? values.attachments : [],
    }
  }

  function review(e: FormEvent) {
    e.preventDefault()
    const offer = build()
    if (offer) setPreview(offer)
    else
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
  }

  async function send(offer: OfferInput) {
    const command = { type: current ? 'revise_offer' : 'send_offer', offer } as const
    // Sent only from a preview of what is on screen now, so this is what the sender saw.
    if (await sending.send(command, mark)) navigate(`requests/${r.id}`)
  }

  const head = (
    <PageHead title={current ? t.offer.editTitle : t.offer.newTitle} back={href(`requests/${r.id}`)}>
      <bdi className="muted">{r.reference}</bdi>
    </PageHead>
  )

  if (preview && !moved && !lost)
    return (
      <div className="page">
        {head}
        <section className="panel stack" aria-labelledby="preview-title">
          <h2 id="preview-title">{t.offer.previewTitle}</h2>
          <p>
            <strong>{ws.business.name}</strong> · {r.title}
          </p>
          <dl className="definitions">
            <dt>{t.offer[preview.kind]}</dt>
            <dd className="price">{f.money(preview.price, preview.currency)}</dd>
            {preview.extras.map((x) => (
              <div key={x.label} style={{ display: 'contents' }}>
                <dt>{x.label}</dt>
                <dd>{f.money(x.amount, preview.currency)}</dd>
              </div>
            ))}
            {preview.extras.length > 0 && (
              <>
                <dt>{t.offer.totalLine}</dt>
                <dd className="price">{f.money(offerTotal(preview), preview.currency)}</dd>
              </>
            )}
            <dt>{t.offer.date}</dt>
            <dd>{f.dateTime(preview.startsAt)}</dd>
            {SIMULATOR && (
              <>
                <dt>{t.offer.duration}</dt>
                <dd>
                  {preview.durationMinutes} {t.common.minutes}
                </dd>
              </>
            )}
            {preview.warranty && (
              <>
                <dt>{t.offer.warranty}</dt>
                <dd>{preview.warranty}</dd>
              </>
            )}
            {preview.terms && (
              <>
                <dt>{t.offer.terms}</dt>
                <dd>{preview.terms}</dd>
              </>
            )}
            {preview.note && (
              <>
                <dt>{t.offer.note}</dt>
                <dd>{preview.note}</dd>
              </>
            )}
            <dt>{t.offer.validity}</dt>
            <dd>{f.dateTime(preview.validUntil)}</dd>
          </dl>
          <FileList files={preview.attachments} />
          {/* The WhatsApp record takes less than the form does, and asks for consent. */}
          {!SIMULATOR && (
            <div className="stack tight small">
              <p className="muted">{t.offer.recordNote}</p>
              <p>{t.offer.consent}</p>
            </div>
          )}
          <div className="row">
            <Button variant="primary" busy={busy} onClick={() => send(preview)}>
              {t.offer.sendNow}
            </Button>
            <Button onClick={() => setPreview(null)}>{t.offer.edit}</Button>
          </div>
        </section>
      </div>
    )

  return (
    <div className="page">
      {head}
      <form className="panel form" onSubmit={review} noValidate>
        {lost && <UnverifiedOffer request={r} onRecheck={sending.recheck} />}
        {moved && (
          <ChangedOffer request={r}>
            <div>
              <Button onClick={() => setSeen(mark)}>{t.offer.reviewed}</Button>
            </div>
          </ChangedOffer>
        )}
        {negotiating && (
          <Notice tone="attention">
            {fill(t.offer.mustLower, { price: f.money(current.price, current.currency) })}
          </Notice>
        )}
        <div className="segmented" role="radiogroup" aria-label={t.offer.newTitle}>
          {(['quick', 'detailed'] as const).map((form) => (
            <label key={form}>
              <input
                type="radio"
                name="form"
                checked={values.form === form}
                onChange={() => set('form', form)}
              />
              <span>{t.offer[form]}</span>
            </label>
          ))}
        </div>
        <fieldset className="field" disabled={Boolean(negotiating)}>
          <legend>{t.offer.kind}</legend>
          <div className="segmented">
            {(['total', 'visit'] as const).map((kind) => (
              <label key={kind}>
                <input
                  type="radio"
                  name="kind"
                  checked={values.kind === kind}
                  onChange={() => set('kind', kind)}
                />
                <span>{t.offer[kind]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid2">
          <Field label={t.offer.price} error={errors.price}>
            <input
              className="ltr"
              inputMode="decimal"
              value={values.price}
              maxLength={10}
              onChange={(e) => set('price', e.target.value)}
            />
          </Field>
          <Field label={t.offer.currency}>
            <select
              value={values.currency}
              disabled={Boolean(negotiating)}
              onChange={(e) => set('currency', e.target.value as Currency)}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label={t.offer.date} error={errors.start}>
            <input
              type="datetime-local"
              value={values.start}
              onChange={(e) => set('start', e.target.value)}
            />
          </Field>
          {SIMULATOR && (
            <Field label={`${t.offer.duration} (${t.common.minutes})`} error={errors.duration}>
              <input
                className="ltr"
                inputMode="numeric"
                value={values.duration}
                maxLength={5}
                onChange={(e) => set('duration', e.target.value)}
              />
            </Field>
          )}
          <Field label={t.offer.validity}>
            <select
              value={values.validHours}
              onChange={(e) => set('validHours', Number(e.target.value))}
            >
              <option value={2}>{t.offer.valid2}</option>
              <option value={6}>{t.offer.valid6}</option>
              <option value={24}>{t.offer.valid24}</option>
              <option value={72}>{t.offer.valid72}</option>
            </select>
          </Field>
          <Field label={t.offer.note} optional>
            <input value={values.note} maxLength={300} onChange={(e) => set('note', e.target.value)} />
          </Field>
        </div>
        {detailed && (
          <>
            <fieldset className="field">
              <legend>{t.offer.extras}</legend>
              <div className="stack tight">
                {values.extras.map((extra, i) => (
                  <div className="row" key={i} style={{ flexWrap: 'nowrap' }}>
                    <input
                      aria-label={t.offer.extraLabel}
                      placeholder={t.offer.extraLabel}
                      value={extra.label}
                      maxLength={60}
                      onChange={(e) =>
                        set(
                          'extras',
                          values.extras.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                        )
                      }
                    />
                    <input
                      aria-label={t.offer.extraAmount}
                      placeholder={t.offer.extraAmount}
                      className="ltr"
                      inputMode="decimal"
                      style={{ maxWidth: 130 }}
                      value={extra.amount}
                      maxLength={10}
                      onChange={(e) =>
                        set(
                          'extras',
                          values.extras.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                        )
                      }
                    />
                    <Button
                      compact
                      variant="ghost"
                      aria-label={t.common.remove}
                      onClick={() =>
                        set(
                          'extras',
                          values.extras.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <X size={15} aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
              {errors.extras && (
                <span className="err" role="alert">
                  {errors.extras}
                </span>
              )}
              {values.extras.length < 8 && (
                <div>
                  <Button
                    compact
                    onClick={() => set('extras', [...values.extras, { label: '', amount: '' }])}
                  >
                    <Plus size={15} aria-hidden />
                    {t.offer.addExtra}
                  </Button>
                </div>
              )}
            </fieldset>
            <div className="grid2">
              <Field label={t.offer.warranty} optional>
                <input
                  value={values.warranty}
                  maxLength={200}
                  onChange={(e) => set('warranty', e.target.value)}
                />
              </Field>
              <Field label={t.offer.terms} optional>
                <textarea
                  value={values.terms}
                  maxLength={500}
                  onChange={(e) => set('terms', e.target.value)}
                />
              </Field>
            </div>
            {SIMULATOR && (
              <FilePicker
                files={values.attachments}
                onChange={(files) => set('attachments', files)}
                max={4}
                label={t.offer.attach}
                hint={t.offer.attachHint}
              />
            )}
          </>
        )}
        <p className="muted small">{t.offer.privacy}</p>
        <div className="row between">
          <Button type="submit" variant="primary" disabled={moved || lost}>
            {t.offer.preview}
          </Button>
          {(dirty || saved) && (
            <span className="row small muted">
              {t.offer.draftSaved}
              <Button
                compact
                variant="ghost"
                onClick={() => (
                  draft.clear(),
                  setValues(blank()),
                  setDirty(false),
                  navigate(`requests/${r.id}`)
                )}
              >
                {t.offer.discardDraft}
              </Button>
            </span>
          )}
        </div>
      </form>
    </div>
  )
}
