import { LANGUAGES, type Lang } from '../i18n'

export function formatters(lang: Lang) {
  const locale = LANGUAGES[lang].locale
  const money = (value: number, currency = 'SAR') =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(value)
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
  return {
    money,
    day: (iso: string) => day.format(new Date(iso)),
    time: (iso: string) => time.format(new Date(iso)),
    dateTime: (iso: string) => day.format(new Date(iso)) + ' ' + time.format(new Date(iso)),
    /** الوقت إذا كان اليوم، وإلا التاريخ. */
    short: (iso: string) =>
      new Date(iso).toDateString() === new Date().toDateString()
        ? time.format(new Date(iso))
        : day.format(new Date(iso)),
  }
}

export const offerTotal = (offer: { price: number; fees: { amount: number }[] }) =>
  offer.price + offer.fees.reduce((sum, fee) => sum + fee.amount, 0)

/** أرقام عربية وهندية إلى لاتينية. */
export const latinDigits = (value: string) =>
  value.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf))

/** جوال سعودي بصيغة 05 أو أي رقم دولي. يرجع null إذا غير صالح. */
export function normalizePhone(input: string) {
  const digits = latinDigits(input).replace(/[\s()-]/g, '')
  const full = digits.replace(/^00/, '+').replace(/^05(\d{8})$/, '+9665$1')
  const phone = full.startsWith('+') ? full.slice(1) : full.startsWith('966') ? full : ''
  return /^[1-9]\d{7,14}$/.test(phone) ? '+' + phone : null
}

/** أرقام هوية (١٠ خانات تبدأ ١ أو ٢)، بطاقات (١٣–١٩ خانة)، آيبان. */
export function looksSensitive(value: string) {
  const text = latinDigits(value).replace(/[\s-]/g, '')
  return /(^|\D)[12]\d{9}(\D|$)/.test(text) || /\d{13,19}/.test(text) || /SA\d{22}/i.test(text)
}

export const normalizeText = (value: string) =>
  latinDigits(value)
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670ـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()

export const linkPattern = /https?:\/\/[^\s<>"'()]+[^\s<>"'().,،؛؟!]/g
export function safeUrl(value: string) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}
