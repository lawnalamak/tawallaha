import { useState } from 'react'
import {
  businessDay, DAY, PRESETS, REQUEST_STATUSES, STATUS_INFO, TERMINAL,
  type FigureKey, type LinkTarget, type Overview, type OverviewQuery, type OverviewSource, type Preset,
} from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { growth } from '../lib/metrics.js'
import { href, useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Gate, ImportStopped } from '../ui/base.js'
import { Bars, Columns } from '../ui/charts.js'

import { OwnerHome } from './owner-home.js'

export function Dashboard() {
  const { can, session } = useApp()
  const off = session.unavailable
  return session.basis === 'actual' && can('staff.view') && off?.requests === 'not_connected'
    && off.users === 'not_connected' && off.partners === 'not_connected'
    ? <OwnerHome /> : <OverviewDashboard />
}

function OverviewDashboard() {
  const { api } = useApp()
  const { L, num, pct, usd, duration, lang, when } = useI18n()
  const { params } = useRoute()
  const preset: Preset = PRESETS.find((p) => p === params.range) ?? 'today'
  const [custom, setCustom] = useState({ from: businessDay(Date.now() - 13 * DAY), to: businessDay(Date.now()) })
  const query: OverviewQuery = preset === 'custom' ? { preset, ...custom } : { preset }
  const key = JSON.stringify(query)
  // Alerts failing must not take the figures with it.
  const data = useLoad(async () => ({ key, o: await api.overview(query), alerts: await api.alerts().catch(() => undefined) }), [api, key], 30_000)
  // The numbers of another period are never shown under this one's name while it loads.
  const current = !data.data || data.data.key === key ? data : { loading: true, error: data.error }
  const why = {
    forbidden: L('لا تملك صلاحية', 'No permission'),
    not_connected: L('المصدر غير مربوط', 'Source not connected'),
    failed: L('المصدر غير متاح', 'Source unavailable'),
    uncovered: L('خارج تغطية المصدر', 'Before source coverage'),
    not_provided: L('المصدر لا يوفر هذا الحقل', 'The source lacks this field'),
    partial: L('قراءة جزئية: لا إجمالي', 'Partial reading: no total'),
    empty: L('لا توجد بيانات', 'No data'),
  }
  const names: Record<OverviewSource, string> = { requests: L('الطلبات', 'Requests'), users: L('المستخدمون', 'Users'), partners: L('الشركاء', 'Partners'), ratings: L('التقييمات', 'Ratings'), costs: L('التكاليف', 'Costs') }
  /** Why a card cannot be opened. The server decides; the console only repeats it. */
  const closed = {
    forbidden: L('لا تملك صلاحية التفاصيل', 'No permission for details'),
    not_built: L('التفاصيل غير مبنية على الخادم بعد', 'Details are not built on the server yet'),
    not_connected: L('التفاصيل غير متاحة: المصدر غير مربوط', 'Details unavailable: source not connected'),
  }

  return (
    <>
      <div className="toolbar">
        {([['today', L('اليوم', 'Today')], ['yesterday', L('أمس', 'Yesterday')], ['week', L('الأسبوع', '7 days')], ['month', L('الشهر', '30 days')], ['custom', L('فترة مخصصة', 'Custom')]] as const).map(([range, label]) => (
          <a key={range} className={`chip ${preset === range ? 'on' : ''}`} href={href('/', { range })}>
            {label}
          </a>
        ))}
        {preset === 'custom' && (
          <>
            <input type="date" aria-label={L('من', 'From')} value={custom.from} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} />
            <input type="date" aria-label={L('إلى', 'To')} value={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} />
          </>
        )}
      </div>
      <Gate state={current}>
        {({ o, alerts }: { o: Overview; alerts?: Awaited<ReturnType<typeof api.alerts>> }) => {
          const period = { from: o.period.from, to: o.period.to }
          const open = REQUEST_STATUSES.filter((x) => !TERMINAL.includes(x)).join(',')
          const allowed = (target: LinkTarget, link: string) => (o.links[target] === 'open' ? link : undefined)
          const noDetails = o.links.requests !== 'open' && <p className="muted small why">{closed[o.links.requests]}</p>

          type Kpi = { label: string; figure: FigureKey; format: (n: number | null) => string; target: LinkTarget; link: string; good?: 'up' | 'down' }
          const kpi = (label: string, figure: FigureKey, format: Kpi['format'], target: LinkTarget, link: string, good: 'up' | 'down' = 'up'): Kpi => ({ label, figure, format, target, link, good })
          const requests = (label: string, figure: FigureKey, format: Kpi['format'], filters: Record<string, string> = {}, good?: 'up' | 'down') =>
            kpi(label, figure, format, 'requests', href('/requests', { ...period, ...filters }), good)
          const rated: LinkTarget = o.links.ai === 'forbidden' ? 'requests' : 'ai'
          const groups: [string, Kpi[]][] = [
            [L('الآن', 'Right now'), [
              kpi(L('الطلبات الحالية', 'Open requests'), 'open', num, 'requests', href('/requests', { status: open })),
              kpi(L('الطلبات المتعثرة', 'Stuck / need staff'), 'stuck', num, 'urgent', href('/urgent')),
              kpi(L('عدد الشركاء', 'Partners'), 'partners', num, 'partners', href('/partners')),
              kpi(L('الشركاء المتاحون', 'Available partners'), 'availablePartners', num, 'partners', href('/partners', { status: 'verified', available: 'true' })),
            ]],
            [L('الطلبات', 'Requests'), [
              requests(L('عدد الطلبات', 'Requests'), 'requests', num),
              requests(L('المكتملة', 'Completed'), 'completed', num, { timeField: 'completedAt' }),
              requests(L('الملغاة', 'Cancelled'), 'cancelled', num, { status: 'cancelled' }, 'down'),
              requests(L('نسبة النجاح', 'Success rate'), 'successRate', pct, { status: 'completed,cancelled,stuck' }),
              requests(L('متوسط زمن الاستجابة', 'Avg response'), 'responseMs', duration, { sort: 'firstResponseMs' }, 'down'),
              requests(L('متوسط زمن الإنجاز', 'Avg completion'), 'completionMs', duration, { timeField: 'completedAt' }, 'down'),
              requests(L('العروض المقدمة', 'Offers'), 'offers', num, { hasOffers: 'yes' }),
            ]],
            [L('النمو والرضا', 'Growth and satisfaction'), [
              kpi(L('مستخدمون جدد', 'New users'), 'newUsers', num, 'users', href('/users', period)),
              requests(L('مستخدمون نشطون', 'Active users'), 'activeUsers', num),
              requests(L('المحادثات', 'Conversations'), 'conversations', num),
              kpi(L('رضا المستخدمين (من ٥)', 'Satisfaction (of 5)'), 'satisfaction', num, rated, rated === 'ai' ? href('/ai', { ...period, rated: 'yes' }) : href('/requests', period)),
            ]],
            [L('التكلفة', 'Cost'), [
              kpi(L('تكلفة اليوم', 'Cost today'), 'costToday', usd, 'finance', href('/finance')),
              kpi(L('تكلفة ٣٠ يومًا', 'Cost, 30 days'), 'costMonth', usd, 'finance', href('/finance')),
              kpi(L('تكلفة الفترة', 'Cost in period'), 'cost', usd, 'finance', href('/finance'), 'down'),
            ]],
          ]

          return (
            <>
              {o.stopped && <ImportStopped stopped={o.stopped} />}
              {o.down.length > 0 && (
                <div className="callout" data-testid="sources">
                  {o.down.map(({ source, reason }) => <p key={source}>{names[source]}: {why[reason]}</p>)}
                </div>
              )}
              {!alerts && <p className="muted" data-testid="alerts-unavailable">{L('التنبيهات غير متاحة: مصدرها غير مربوط أو تعذر.', 'Alerts are unavailable: no source, or it failed.')}</p>}
              {alerts && alerts.length > 0 && (
                <Card title={L('يحتاج تدخلك', 'Needs your attention')}>
                  <ul className="alerts">
                    {alerts.map((a) => (
                      <li key={a.id}>
                        <a href={`#${a.link}`}>
                          <Badge tone={a.severity === 'critical' ? 'bad' : 'warn'}>{a.severity === 'critical' ? L('حرج', 'Critical') : L('تنبيه', 'Warning')}</Badge>
                          <span>{lang === 'ar' ? a.titleAr : a.titleEn}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              {groups.map(([title, items]) => (
                <section key={title}>
                  <h2 className="group">{title}</h2>
                  <div className="kpis">
                    {items.map((k) => {
                      const figure = o.figures[k.figure]
                      const delta = figure.state === 'ok' ? growth(figure.value, figure.previous) : null
                      const blocked = o.links[k.target] === 'open' ? undefined : closed[o.links[k.target] as keyof typeof closed]
                      // A part of the partners can still be listed, only not counted; the card's filtered view cannot.
                      const listable = figure.state === 'ok' || (figure.state === 'partial' && k.figure === 'partners')
                      const link = listable ? allowed(k.target, k.link) : undefined
                      const Box = link ? 'a' : 'div'
                      return (
                        <Box className="kpi" key={k.label} href={link}>
                          <span className="muted">{k.label}</span>
                          <strong className={figure.state === 'ok' ? '' : 'muted gap'}>{figure.state === 'ok' ? k.format(figure.value) : why[figure.state]}</strong>
                          {delta !== null && (
                            <small className={delta === 0 ? 'muted' : delta > 0 === (k.good === 'up') ? 'up' : 'down'}>
                              {delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {pct(Math.abs(delta))} {L('عن الفترة السابقة', 'vs previous')}
                            </small>
                          )}
                          {blocked && <small className="muted why">{blocked}</small>}
                        </Box>
                      )
                    })}
                  </div>
                </section>
              ))}
              <div className="grid two">
                <Card title={L('الطلبات يوميًا', 'Requests per day')}>
                  {o.daily.state !== 'ok' ? <div className="empty">{why[o.daily.state]}</div> : <Columns format={num} points={o.daily.days.map((d) => ({ label: `${d.day.slice(8)}/${d.day.slice(5, 7)}`, value: d.count, link: allowed('requests', href('/requests', { from: d.from, to: d.to })) }))} />}
                  {noDetails}
                </Card>
                <Card title={L('توزيع الحالات في الفترة', 'Status mix in period')}>
                  {o.statusMix.state !== 'ok' ? <div className="empty">{why[o.statusMix.state]}</div> : <Bars format={num} points={o.statusMix.counts.map(({ status, count }) => ({ label: STATUS_INFO[status][lang], value: count, link: allowed('requests', href('/requests', { ...period, status })) }))} />}
                  {noDetails}
                </Card>
              </div>
              <p className="muted small">
                {L('آخر تحديث', 'Updated')}: {when(data.at!)}
                {o.asOf !== null && <> — {L('أقدم مصدر معروض', 'Oldest source shown')}: {when(o.asOf)}</>}
              </p>
            </>
          )
        }}
      </Gate>
    </>
  )
}
