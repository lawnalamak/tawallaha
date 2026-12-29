import { useStore } from '../data/store'
import { offerTotal } from '../lib/format'
import { OfferState, RequestRow } from '../ui/cards'
import { Empty, Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'

/** ما حفظه المستخدم بنفسه: طلبات، وعروض تفتح مقارنة طلبها. */
export function Saved() {
  const { t, fmt } = usePrefs()
  const { data } = useStore()
  if (!data) return <Page title={t('navSaved')}>{null}</Page>
  const requests = data.requests.filter((r) => r.saved)
  const offers = data.offers.filter((o) => o.saved)

  return (
    <Page title={t('navSaved')}>
      {!requests.length && !offers.length && <Empty>{t('emptySaved')}</Empty>}
      {requests.length > 0 && (
        <section>
          <h2>{t('navRequests')}</h2>
          <div className="list">
            {requests.map((r) => (
              <RequestRow key={r.id} request={r} />
            ))}
          </div>
        </section>
      )}
      {offers.length > 0 && (
        <section>
          <h2>{t('savedOffers')}</h2>
          <div className="list">
            {offers.map((o) => (
              <a
                key={o.id}
                className="conversation"
                href={'#/requests/' + encodeURIComponent(o.requestId) + '/compare'}
              >
                <strong dir="auto">{o.provider.name}</strong>
                <b>
                  {fmt.money(offerTotal(o), o.currency)}
                  {o.priceKind === 'visit' && <small> {t('visitOnly')}</small>}
                </b>
                <OfferState offer={o} />
                <span dir="auto">{data.requests.find((r) => r.id === o.requestId)?.title}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </Page>
  )
}
