import { useState } from 'react'
import { Bookmark } from 'lucide-react'
import { offerVersion, type Offer } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { shareText } from '../lib/device'
import { latinDigits, offerTotal } from '../lib/format'
import { go } from '../lib/router'
import { useAct } from '../ui/actions'
import { ApprovalCard, OfferState, Simulate } from '../ui/cards'
import { Empty, Page, Sheet } from '../ui/common'
import { live, offerState, useExpiry } from '../ui/offers'
import { usePrefs } from '../ui/prefs'

export function Compare({ id }: { id: string }) {
  const { t, fmt, toast } = usePrefs()
  const { data, gateway } = useStore()
  const act = useAct()
  const [target, setTarget] = useState<{ offer: Offer; value: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [order, setOrder] = useState('')
  const offers = data?.offers.filter((o) => o.requestId === id) ?? []
  const request = data?.requests.find((r) => r.id === id)
  useExpiry(offers)
  // النافذة لا تبقى لعرض ليس في بيانات صاحب الجلسة، ولا ترسل على غير ما فُتحت عليه.
  const current = target && offers.find((o) => o.id === target.offer.id)
  const changed = !!current && (!live(current) || offerVersion(current) !== offerVersion(target!.offer))
  const approvals = data?.approvals.filter((a) => a.requestId === id && a.state === 'pending') ?? []
  const active = offers.filter((o) => live(o) || offerState(o) === 'negotiating')
  const lowest =
    active.length > 1 &&
    active.every((o) => o.currency === active[0].currency && o.priceKind === active[0].priceKind)
      ? Math.min(...active.map(offerTotal))
      : null
  const known = (value: (o: Offer) => number | undefined) =>
    offers.filter((o) => value(o) !== undefined).length > 1
  const start = (o: Offer) => (o.scheduledStart ? Date.parse(o.scheduledStart) : undefined)
  const rating = (o: Offer) => (o.provider.rating !== undefined ? -o.provider.rating : undefined)
  // لا يظهر ترتيب إلا إذا وُجد ما يرتَّب به. «الأفضل مطابقة» والترشيح ينتظران بيانات الخادم.
  const sorts = [
    lowest !== null && (['sortCheapest', offerTotal] as const),
    known(start) && (['sortFastest', start] as const),
    known(rating) && (['sortRated', rating] as const),
  ].filter((s) => !!s)
  const by = sorts.find(([key]) => key === order)?.[1]
  const sorted = by ? [...offers].sort((a, b) => (by(a) ?? Infinity) - (by(b) ?? Infinity)) : offers
  const list = (items: string[]) => (items.length ? items.join('، ') : t('notProvided'))
  const open =
    request && !['completed', 'cancelled', 'confirmed', 'in_progress', 'paused'].includes(request.status)

  const rows: [string, (o: Offer) => React.ReactNode][] = [
    [
      t('total'),
      (o) => (
        <>
          <b className="total">{fmt.money(offerTotal(o), o.currency)}</b>
          {o.priceKind === 'visit' && <small>{t('visitOnly')}</small>}
          {live(o) && lowest === offerTotal(o) && <small className="good">{t('cheapest')}</small>}
          {request?.currency === o.currency &&
            request.budget !== undefined &&
            offerTotal(o) > request.budget && (
              <small className="over">+{fmt.money(offerTotal(o) - request.budget, o.currency)}</small>
            )}
        </>
      ),
    ],
    [t('price'), (o) => fmt.money(o.price, o.currency)],
    [
      t('fees'),
      (o) =>
        o.fees.length
          ? o.fees.map((f) => `${f.label}: ${fmt.money(f.amount, o.currency)}`).join('، ')
          : t('notProvided'),
    ],
    ...(offers.some((o) => o.previousPrice !== undefined)
      ? ([
          [
            t('before'),
            (o: Offer) =>
              o.previousPrice !== undefined ? <s>{fmt.money(o.previousPrice, o.currency)}</s> : '—',
          ],
        ] as [string, (o: Offer) => React.ReactNode][])
      : []),
    [
      t('eta'),
      (o) =>
        o.scheduledStart
          ? fmt.dateTime(o.scheduledStart) + ' · ' + o.durationMinutes + ' ' + t('quoteMinutes')
          : (o.eta ?? t('notProvided')),
    ],
    [
      t('distance'),
      (o) => (o.distanceKm !== undefined ? t('km', { n: o.distanceKm }) : t('notProvided')),
    ],
    [t('warranty'), (o) => o.warranty ?? t('notProvided')],
    [t('included'), (o) => list(o.included)],
    [t('excluded'), (o) => list(o.excluded)],
    [
      t('rating'),
      (o) => (
        <>
          {o.provider.rating !== undefined
            ? t('ratingOf', { v: o.provider.rating, n: o.provider.ratingCount ?? 0 })
            : t('notProvided')}
          <small>{t(o.provider.verified ? 'verified' : 'unverified')}</small>
        </>
      ),
    ],
    [t('validUntil'), (o) => (o.validUntil ? fmt.dateTime(o.validUntil) : t('notProvided'))],
    [t('terms'), (o) => o.terms ?? t('notProvided')],
  ]

  const run = async (
    offer: Offer,
    action: 'accept' | 'reject' | 'better' | 'discount',
    amount?: number,
  ) => {
    setBusy(true)
    const ok = await act({
      type: 'offer.action',
      offerId: offer.id,
      action,
      target: amount,
      seen: offerVersion(offer),
    })
    // التأكيد يظهر أمام المستخدم فورًا، لا في أعلى الصفحة خارج نظره.
    if (ok && action === 'accept') setConfirming(true)
    setBusy(false)
  }
  /** بلا أسماء مزودين ولا وصف طلب ولا أي بيانات شخصية. */
  const share = () => {
    const lines = sorted.flatMap((o, i) => {
      if (!active.includes(o) || offerState(o) === 'expired') return []
      const details = [
        `${t('option', { n: i + 1 })}: ${fmt.money(offerTotal(o), o.currency)}`,
        o.priceKind === 'visit' && t('visitOnly'),
        o.scheduledStart ? fmt.dateTime(o.scheduledStart) : o.eta,
        o.warranty,
      ]
      return [details.filter(Boolean).join('، ')]
    })
    if (!lines.length) return toast('offerExpired')
    void shareText([t('compareTitle'), ...lines, 'https://tawallaha.com'].join('\n')).then(
      (r) => r === 'copied' && toast('copied'),
    )
  }

  return (
    <Page title={t('compareTitle')} back={'/requests/' + id}>
      {!offers.length ? (
        <Empty>{t('noOffers')}</Empty>
      ) : (
        <>
          {!confirming && approvals.map((a) => <ApprovalCard key={a.id} approval={a} />)}
          <p className="hint">{t('noPayment')}</p>
          {sorts.length > 0 && (
            <div className="filters sorting" role="group" aria-label={t('sortBy')}>
              {sorts.map(([key]) => (
                <button
                  key={key}
                  className={order === key ? 'on' : ''}
                  aria-pressed={order === key}
                  onClick={() => setOrder(order === key ? '' : key)}
                >
                  {t(key)}
                </button>
              ))}
            </div>
          )}
          <div className="compare" tabIndex={0} role="region" aria-label={t('compareTitle')}>
            <table>
              <thead>
                <tr>
                  <td />
                  {sorted.map((o) => (
                    <th key={o.id} scope="col" className={'offer-' + offerState(o)}>
                      <span dir="auto">{o.provider.name}</span>
                      <OfferState offer={o} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, cell]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {sorted.map((o) => (
                      <td key={o.id} className={'offer-' + offerState(o)}>
                        {cell(o)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="choices">
                  <td />
                  {sorted.map((o) => (
                    <td key={o.id}>
                      {gateway.mode === 'demo' && live(o) && open && (
                        <>
                          <button
                            className="button small"
                            disabled={busy}
                            onClick={() => void run(o, 'accept')}
                          >
                            {t('choose')}
                          </button>
                          <button className="link" disabled={busy} onClick={() => void run(o, 'better')}>
                            {t('better')}
                          </button>
                          <button
                            className="link"
                            disabled={busy}
                            onClick={() => setTarget({ offer: o, value: '' })}
                          >
                            {t('discount')}
                          </button>
                          <button
                            className="link danger"
                            disabled={busy}
                            onClick={() => void run(o, 'reject')}
                          >
                            {t('reject')}
                          </button>
                        </>
                      )}
                      <button
                        className="link"
                        aria-pressed={o.saved}
                        onClick={() => void act({ type: 'offer.save', offerId: o.id, saved: !o.saved })}
                      >
                        <Bookmark size={14} fill={o.saved ? 'currentColor' : 'none'} />{' '}
                        {t(o.saved ? 'savedOffer' : 'saveOffer')}
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <button className="button quiet" disabled={!active.length} onClick={share}>
            {t('shareComparison')}
          </button>
          <p className="hint">{t('shareComparisonNote')}</p>
          <div className="manage">
            <button className="link" onClick={() => go('/requests/' + id)}>
              {t('setBudget')}
            </button>
            <button
              className="link"
              onClick={() =>
                void act({ type: 'request.alternatives', requestId: id }).then(
                  (ok) => ok && go('/chat/' + encodeURIComponent(id)),
                )
              }
            >
              {t('alternatives')}
            </button>
          </div>
          <Simulate requestId={id} />
        </>
      )}
      {confirming && approvals.length > 0 && (
        <Sheet title={t('approvalTitle')} onClose={() => setConfirming(false)}>
          {approvals.map((a) => (
            <ApprovalCard key={a.id} approval={a} />
          ))}
        </Sheet>
      )}
      {target && current && (
        <Sheet title={t('discount')} onClose={() => setTarget(null)}>
          {changed ? (
            <p role="alert">{t('offerChanged')}</p>
          ) : (
            <>
              <label className="field">
                {t('targetPrice')}
                <input
                  inputMode="decimal"
                  dir="ltr"
                  value={target.value}
                  onChange={(e) => setTarget({ ...target, value: latinDigits(e.target.value) })}
                />
              </label>
              <button
                className="button"
                onClick={() => {
                  void run(
                    target.offer,
                    'discount',
                    Number(target.value) > 0 ? Number(target.value) : undefined,
                  )
                  setTarget(null)
                }}
              >
                {t('askProvider')}
              </button>
            </>
          )}
        </Sheet>
      )}
    </Page>
  )
}
