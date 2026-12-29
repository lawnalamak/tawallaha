import { Reveal } from './people.js'
import type { PartnerRow, PartnerStatus } from '../../../../../shared/contracts/admin/index.js'
import { coverageGaps, DAY, rowsOf } from '../lib/metrics.js'
import { useI18n } from '../lib/i18n.js'
import { categoryOptions, cityOptions } from '../lib/options.js'
import { href } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Facts, Gate, Off, useShortReason } from '../ui/base.js'
import { ListView } from '../ui/list.js'

/** A rate given out of 100, as a share of one. */
const share = (rate: number | undefined) => (rate === undefined ? undefined : rate / 100)

function PartnerBadge({ status }: { status?: PartnerStatus }) {
  const { L } = useI18n()
  const map = { pending: ['warn', L('طلب تسجيل', 'Pending')], verified: ['ok', L('موثّق', 'Verified')], suspended: ['bad', L('متوقف', 'Suspended')], rejected: ['mute', L('مرفوض', 'Rejected')] } as const
  return status ? <Badge tone={map[status][0]}>{map[status][1]}</Badge> : <>—</>
}

export function Partners() {
  const { L, num, pct } = useI18n()
  const { session } = useApp()
  const why = useShortReason()
  const gaps = session.unavailable?.coverage
  return (
    <>
      {(!gaps || session.basis !== 'actual') && <div className="row wrap">
        {gaps ? <Off reason={why(gaps)}>{L('فجوات التغطية', 'Coverage gaps')}</Off> : <a className="chip" href="#/coverage">{L('فجوات التغطية', 'Coverage gaps')}</a>}
      </div>}
      <ListView
        resource="partners" path="/partners" defaultSort="name" rowLink={(p) => `#/partners/${p.id}`}
        presets={[
          { label: L('طلبات التسجيل', 'Registrations'), params: { status: 'pending' }, needs: ['status'] },
          { label: L('المتاحون', 'Available'), params: { available: 'true' }, needs: ['available'] },
          { label: L('المتوقفون', 'Suspended'), params: { status: 'suspended' }, needs: ['status'] },
          { label: L('غير المستجيبين', 'Unresponsive'), params: { responsive: 'no' }, needs: ['responsive'] },
          { label: L('الضيوف', 'Guests'), params: { guest: 'true' }, needs: ['guest'] },
        ]}
        filters={[
          { key: 'status', label: L('الحالة', 'Status'), options: [['pending', L('طلب تسجيل', 'Pending')], ['verified', L('موثّق', 'Verified')], ['suspended', L('متوقف', 'Suspended')], ['rejected', L('مرفوض', 'Rejected')]] },
          { key: 'kind', label: L('النوع', 'Kind'), options: [['company', L('منشأة', 'Company')], ['individual', L('فرد', 'Individual')]] },
          { key: 'city', label: L('المدينة', 'City'), options: cityOptions },
          { key: 'services', label: L('الخدمة', 'Service'), options: categoryOptions },
        ]}
        columns={[
          { key: 'name', title: L('الجهة', 'Partner'), render: (p) => p.name ?? <>{p.id} <span className="muted">{L('الاسم مخفي', 'name hidden')}</span></>, sortable: true },
          { key: 'status', title: L('الحالة', 'Status'), render: (p) => <PartnerBadge status={p.status} /> },
          { key: 'phone', title: L('واتساب','WhatsApp'), render: (p) => <bdi dir="ltr">{p.phone || L('غير مسجّل','Not provided')}</bdi> },
          { key: 'city', title: L('المدينة', 'City'), render: (p) => p.city ?? '—' },
          { key: 'services', title: L('الخدمات', 'Services'), render: (p) => p.services?.join('، ') ?? '—' },
          { key: 'available', title: L('استقبال الطلبات','Receiving'), render: p => p.available === undefined ? '—' : p.available ? L('مفعّل','Enabled') : L('متوقف','Off') },
          { key: 'responseRate', title: L('الاستجابة', 'Response'), render: (p) => pct(share(p.responseRate)), sortable: true },
          { key: 'completionRate', title: L('الإنجاز', 'Completion'), render: (p) => pct(share(p.completionRate)), sortable: true },
          { key: 'rating', title: L('التقييم', 'Rating'), render: (p) => num(p.rating), sortable: true },
        ]}
      />
    </>
  )
}

/** The flags the known figures raise, and whether every figure was known: only then does "none" mean none. */
export function qualityFlags(p: PartnerRow, L: (ar: string, en: string) => string) {
  const flags = [
    p.responseRate !== undefined && p.responseRate < 40 && L('استجابة ضعيفة', 'Low response rate'),
    p.completionRate !== undefined && p.completionRate < 70 && L('إنجاز ضعيف', 'Low completion'),
    p.rating !== undefined && p.rating < 3.5 && L('تقييم منخفض', 'Low rating'),
    p.complaints !== undefined && p.complaints >= 3 && L('شكاوى متكررة', 'Repeated complaints'),
  ].filter(Boolean) as string[]
  return { flags, complete: [p.responseRate, p.completionRate, p.rating, p.complaints].every((x) => x !== undefined) }
}

export function PartnerPage({ id }: { id: string }) {
  const { api, can, session } = useApp()
  const { L, num, pct, when } = useI18n()
  const state = useLoad(async () => ({
    p: (await api.list('partners', { filters: { id } })).rows[0],
    changes: can('audit.view') ? (await api.list('audit', { filters: { target: id }, sort: 'at' })).rows : undefined,
  }), [api, id])
  return (
    <Gate state={state}>
      {({ p, changes }) => {
        if (!p) return <div className="empty">{L('الجهة غير موجودة', 'Partner not found')}</div>
        const base = { targetId: p.id, expectedVersion: p.version }
        const { flags, complete } = qualityFlags(p, L)
        const yesNo = (v: boolean | undefined) => (v === undefined ? '—' : v ? L('نعم', 'Yes') : L('لا', 'No'))
        return (
          <div className="grid two">
            <Card title={<>{p.name ?? p.id} <PartnerBadge status={p.status} /></>} aside={api.switchboard && can('requests.view') && can('comms.view') && <a className="chip" href={'#/pbx?partner='+p.id}>{L('فتح السنترال','Open PBX')}</a>}>
              <Facts items={[
                [L('الاسم', 'Name'), p.name ?? <span className="muted">{L('مخفي: لا يظهر إلا اسم المنشأة', 'Hidden: only a company is named')}</span>],
                [L('النوع', 'Kind'), p.kind === undefined ? '—' : p.kind === 'company' ? L('منشأة', 'Company') : L('فرد', 'Individual')],
                [L('شريك ضيف', 'Guest'), yesNo(p.guest)],
                [L('متاح الآن', 'Available'), yesNo(p.available)],
                [L('الفروع', 'Branches'), num(p.branches)],
                [L('واتساب','WhatsApp'), <bdi dir="ltr">{p.phone ?? '—'}</bdi>],
                ...(api.live && p.phone && can('comms.view') ? [[L('آخر تحقق من الجوال','Last phone verification'),
                  p.lastPhoneVerification === null ? L('لا يوجد وقت محفوظ','No retained timestamp') :
                    p.lastPhoneVerification ? when(p.lastPhoneVerification) : L('تعذّر التحقق','Unavailable')] as [string,string]] : []),
                [L('المدينة', 'City'), p.city ?? '—'],
                [L('مناطق التغطية', 'Coverage'), p.coverage?.join('، ') ?? '—'],
                [L('الخدمات', 'Services'), p.services?.join('، ') ?? '—'],
                [L('سبب الإيقاف', 'Suspension reason'), p.suspendReason ?? '—'],
              ]} />
              {api.live && p.phone && can('comms.view') && <p className="muted small">
                {L('التحقق يثبت إدخال رمز صحيح. يبقى وقت التحقق السابق حتى أول رسالة أو سبعة أيام.', 'Verification indicates a correct code. The previous timestamp lasts until the first message or seven days.')} <a href="#/comms">{L('سجل التسليم','Delivery log')}</a>
              </p>}
              <Reveal key={p.id} userId={p.id} />
              {session.unavailable?.recordActions ? <p className="muted small" data-testid="read-only">{L('للقراءة فقط: لا إجراءات على السجلات في هذا الخادم بعد.', 'Read only: this server has no actions on records yet.')}</p> : (
              <div className="row wrap">
                {can('partners.review') && p.status === 'pending' && (
                  <>
                    <ActionButton spec={{ ...base, action: 'partner.verify', label: L('اعتماد التوثيق', 'Verify') }} />
                    <ActionButton spec={{ ...base, action: 'partner.reject', label: L('رفض', 'Reject'), danger: true }} />
                  </>
                )}
                {can('partners.suspend') && p.status === 'verified' && <ActionButton spec={{ ...base, action: 'partner.suspend', label: L('إيقاف', 'Suspend'), danger: true }} />}
                {can('partners.suspend') && p.status === 'suspended' && <ActionButton spec={{ ...base, action: 'partner.reinstate', label: L('إعادة التفعيل', 'Reinstate') }} />}
              </div>
              )}
              {p.status === 'pending' && !session.unavailable?.recordActions && <p className="muted small">{L('مستندات التوثيق: لا يوجد مصدر لها بعد. راجعها خارج اللوحة قبل الاعتماد.', 'Verification documents have no source yet; review them before verifying.')}</p>}
            </Card>
            <Card title={L('الأداء والجودة', 'Performance and quality')}>
              <Facts items={[
                [L('معدل الاستجابة', 'Response rate'), pct(share(p.responseRate))],
                [L('قبول العروض', 'Offer acceptance'), pct(share(p.acceptRate))],
                [L('معدل الإنجاز', 'Completion'), pct(share(p.completionRate))],
                [L('التقييم', 'Rating'), num(p.rating)],
                [L('الشكاوى', 'Complaints'), num(p.complaints)],
                [L('آخر رد', 'Last response'), when(p.lastResponseAt)],
              ]} />
              {flags.length ? flags.map((f) => <Badge key={f} tone="warn">{f}</Badge>) : complete ? <Badge tone="ok">{L('لا ملاحظات جودة', 'No quality flags')}</Badge> : <p className="muted">{L('بيانات الجودة غير مكتملة من المصدر', 'The source gives incomplete quality figures')}</p>}
            </Card>
            <Card title={L('سجل التغييرات', 'Change log')}>
              {changes === undefined ? <p className="muted">{L('لا تملك صلاحية سجل التدقيق', 'No audit permission')}</p> : (
                <ul className="plain">
                  {changes.map((c) => <li key={c.id}>{when(c.at)} — {c.action} ({c.result}) — {c.reason}</li>)}
                  {p.createdAt !== undefined && <li className="muted">{when(p.createdAt)} — {L('سُجلت الجهة', 'Registered')}</li>}
                </ul>
              )}
            </Card>
          </div>
        )
      }}
    </Gate>
  )
}

export function Coverage() {
  const { api } = useApp()
  const { L, num } = useI18n()
  const state = useLoad(async () => {
    const s = await api.records()
    const since = Date.now() - 30 * DAY
    return coverageGaps(rowsOf(s.requests, since), rowsOf(s.partners), since).slice(0, 30)
  }, [api])
  return (
    <Card title={L('أعلى الطلب مقابل أقل الشركاء (٣٠ يومًا)', 'High demand, low supply (30 days)')}>
      <Gate state={state}>
        {(rows) => (
          <div className="scroll">
            <table>
              <thead><tr>{[L('المدينة', 'City'), L('المجال', 'Service'), L('الطلبات', 'Demand'), L('شركاء متاحون', 'Available partners'), L('طلب لكل شريك', 'Per partner')].map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((g) => (
                  <tr key={g.id}>
                    <td>{g.city}</td>
                    <td><a href={href('/requests', { city: g.city, category: g.category, from: Date.now() - 30 * DAY, to: Date.now() })}>{g.category}</a></td>
                    <td>{num(g.demand)}</td>
                    <td>{g.supply === 0 ? <Badge tone="bad">{L('لا يوجد', 'None')}</Badge> : num(g.supply)}</td>
                    <td>{g.supply ? num(g.demand / g.supply) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Gate>
    </Card>
  )
}
