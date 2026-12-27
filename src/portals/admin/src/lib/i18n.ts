import { createContext, useContext } from 'react'

export type Lang = 'ar' | 'en'
export const LangContext = createContext<Lang>('ar')

export function useI18n() {
  const lang = useContext(LangContext)
  const locale = lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB'
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' })
  return {
    lang,
    L: (ar: string, en: string) => (lang === 'ar' ? ar : en),
    num: (n: number | null | undefined) => (n == null ? '—' : number.format(n)),
    pct: (n: number | null | undefined) => (n == null ? '—' : `${number.format(n * 100)}%`),
    usd: (n: number | null | undefined, digits = 2) => (n == null ? '—' : `$${n.toFixed(digits)}`),
    when: (t: number | undefined) => (t ? time.format(t) : '—'),
    duration: (ms: number | null | undefined) => {
      if (ms == null) return '—'
      const [value, ar, en] = ms < 60_000 ? [ms / 1000, 'ث', 's'] : ms < 3_600_000 ? [ms / 60_000, 'د', 'm'] : ms < 172_800_000 ? [ms / 3_600_000, 'س', 'h'] : [ms / 86_400_000, 'يوم', 'd']
      return `${number.format(value as number)} ${lang === 'ar' ? ar : en}`
    },
  }
}
