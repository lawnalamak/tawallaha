import { ar, type Dictionary } from './ar'
import { en } from './en'

/** Add a language here: a dictionary that satisfies `Dictionary` plus its direction. */
export const LOCALES = {
  ar: { dictionary: ar, dir: 'rtl', intl: 'ar-SA-u-ca-gregory-nu-latn' },
  en: { dictionary: en, dir: 'ltr', intl: 'en-GB' },
} as const
export type Locale = keyof typeof LOCALES
export type { Dictionary }

export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all))

export function formatters(locale: Locale) {
  const tag = LOCALES[locale].intl
  const zone = { timeZone: 'Asia/Riyadh' } as const
  const dateTime = new Intl.DateTimeFormat(tag, {
    ...zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
  const date = new Intl.DateTimeFormat(tag, { ...zone, day: 'numeric', month: 'short' })
  const time = new Intl.DateTimeFormat(tag, { ...zone, hour: 'numeric', minute: '2-digit' })
  const relative = new Intl.RelativeTimeFormat(tag, { numeric: 'auto' })
  const number = new Intl.NumberFormat(tag, { maximumFractionDigits: 2 })
  const percent = new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 0 })
  return {
    number: (n: number) => number.format(n),
    percent: (n: number) => percent.format(n),
    money: (n: number, currency: string) =>
      new Intl.NumberFormat(tag, {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
        minimumFractionDigits: 0,
      }).format(n),
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    date: (iso: string) => date.format(new Date(iso)),
    time: (iso: string) => time.format(new Date(iso)),
    relative(iso: string, now = Date.now()) {
      const minutes = Math.round((Date.parse(iso) - now) / 60_000)
      if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
      if (Math.abs(minutes) < 48 * 60) return relative.format(Math.round(minutes / 60), 'hour')
      return relative.format(Math.round(minutes / 1440), 'day')
    },
  }
}
export type Formatters = ReturnType<typeof formatters>
