import { useEffect, useState } from 'react'
import { offerVersion, type Approval, type Offer } from '../../../../shared/contracts/personal'

/** اللقطة تُحدَّث كل حين، والصلاحية قد تنتهي والصفحة مفتوحة. */
export const offerState = (offer: Offer): Offer['state'] =>
  (offer.state === 'active' || offer.state === 'negotiating') &&
  offer.validUntil &&
  !(Date.parse(offer.validUntil) > Date.now())
    ? 'expired'
    : offer.state

export const live = (offer: Offer) => offerState(offer) === 'active'

/** موافقة حجز لم يعد عرضها قائمًا كما طُلبت عليه. */
export const outdated = (approval: Approval, offers: Offer[]) => {
  if (!approval.offerId) return false
  const offer = offers.find((o) => o.id === approval.offerId)
  return !offer || !live(offer) || offerVersion(offer) !== approval.offerVersion
}

/** يعيد رسم الشاشة لحظة انتهاء أقرب عرض معروض. */
export function useExpiry(offers: Offer[]) {
  const [, tick] = useState(0)
  const now = Date.now()
  const next = Math.min(
    ...offers
      .filter((o) => (o.state === 'active' || o.state === 'negotiating') && o.validUntil)
      .map((o) => Date.parse(o.validUntil!))
      .filter((at) => at >= now),
  )
  useEffect(() => {
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => tick((n) => n + 1), Math.min(next - Date.now() + 50, 2 ** 31 - 1))
    return () => clearTimeout(timer)
  })
}
