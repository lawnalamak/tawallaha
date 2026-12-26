export interface Offer {
  id: string
  price?: number
  currency?: string
  /** Delivery, installation and other charges; undefined means unknown, not zero. */
  fees?: number
  distanceKm?: number
  availableAt?: string
  rating?: number
  features: string[]
  observedAt: string
}

export interface Requirements {
  maxPrice?: number
  currency?: string
  neededBy?: string
  mustHave?: string[]
  niceToHave?: string[]
  priority?: 'price' | 'quality' | 'speed' | 'distance'
  /** Offers older than this are flagged as possibly stale. */
  maxAgeDays?: number
}

export interface Ranked {
  offer: Offer
  total: number | null
  score: number
  unknowns: string[]
}

export interface Ranking {
  ranked: Ranked[]
  rejected: Array<{ offer: Offer; reasons: string[] }>
}

/** Hard requirements reject; preferences only order. Unknown data is reported, never assumed. */
export function rankOffers(offers: readonly Offer[], req: Requirements, now: string): Ranking {
  const ranked: Ranked[] = []
  const rejected: Ranking['rejected'] = []

  for (const offer of offers) {
    const total = offer.price === undefined ? null : offer.price + (offer.fees ?? 0)
    const reasons: string[] = []
    const unknowns: string[] = []

    if (total === null) unknowns.push('price')
    else if (offer.fees === undefined) unknowns.push('fees')
    const otherCurrency = req.currency !== undefined && offer.currency !== req.currency
    if (req.maxPrice !== undefined && total !== null) {
      if (otherCurrency) unknowns.push('currency')
      else if (total > req.maxPrice) reasons.push('over_budget')
    }
    if (req.neededBy !== undefined) {
      if (offer.availableAt === undefined) unknowns.push('availability')
      else if (Date.parse(offer.availableAt) > Date.parse(req.neededBy)) reasons.push('too_late')
    }
    for (const feature of req.mustHave ?? []) {
      if (!offer.features.includes(feature)) reasons.push(`missing:${feature}`)
    }
    const ageDays = (Date.parse(now) - Date.parse(offer.observedAt)) / 86_400_000
    if (ageDays > (req.maxAgeDays ?? 7)) unknowns.push('stale')

    if (reasons.length) rejected.push({ offer, reasons })
    else ranked.push({ offer, total, score: 0, unknowns })
  }

  const priority = req.priority ?? 'price'
  const key = (r: Ranked): number => {
    if (priority === 'quality') return -(r.offer.rating ?? 0)
    if (priority === 'speed')
      return r.offer.availableAt ? Date.parse(r.offer.availableAt) : Infinity
    if (priority === 'distance') return r.offer.distanceKm ?? Infinity
    return r.total ?? Infinity
  }
  const nice = (r: Ranked) =>
    (req.niceToHave ?? []).filter((f) => r.offer.features.includes(f)).length

  ranked.sort(
    (a, b) => compare(key(a), key(b)) || nice(b) - nice(a) || a.unknowns.length - b.unknowns.length,
  )
  ranked.forEach((r, i) => (r.score = ranked.length - i))
  return { ranked, rejected }
}

const compare = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1)
