import { ATTENTION, languageLabel, STATUS_INFO, TERMINAL, type Priority, type RequestRow, type RequestView } from '../../../../../shared/contracts/admin/index.js'
import { urgentOrder } from '../api/query.js'
import { useI18n } from '../lib/i18n.js'
import { categoryOptions, cityOptions, statusOptions } from '../lib/options.js'
import { href, useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Facts, Gate, Missing, ImportStopped, NothingRead, Partial, StatusBadge, useMessageNames } from '../ui/base.js'
import { ListView, type Column } from '../ui/list.js'

export function PriorityBadge({ value }: { value?: Priority }) {
  const { L } = useI18n()
  const map = { critical: ['bad', L('حرج', 'Critical')], high: ['warn', L('عالٍ', 'High')], normal: ['mute', L('عادي', 'Normal')], low: ['mute', L('منخفض', 'Low')] } as const
  return value ? <Badge tone={map[value][0]}>{map[value][1]}</Badge> : <>—</>
}

export function useRequestColumns(): Column<RequestRow>[] {
  const { L, when, duration, num } = useI18n()
  const { session } = useApp()
  if (session.basis === 'actual' && !session.unavailable?.system) return [
    { key: 'id', title: L('رقم الطلب','Request'), render: r => <bdi>{r.id}</bdi> },
    { key: 'channel', title: L('القناة','Channel'), render: r => r.id.startsWith('wr_') ? L('واتساب','WhatsApp') : L('التطبيق','App') },
    { key: 'status', title: L('الحالة','Status'), render: r => <StatusBadge status={r.status} /> },
    { key: 'offersCount', title: L('العروض','Offers'), render: r => num(r.offersCount), sortable: true },
    { key: 'createdAt', title: L('وقت الطلب','Created'), render: r => when(r.createdAt), sortable: true },
  ]
  return [
    { key: 'id', title: L('رقم الطلب', 'Request'), render: (r) => r.id },
    { key: 'status', title: L('الحالة', 'Status'), render: (r) => <StatusBadge status={r.status} /> },
    { key: 'need', title: L('الاحتياج', 'Need'), render: (r) => <span className="clip">{r.need ?? '—'}</span> },
    { key: 'city', title: L('المدينة', 'City'), render: (r) => r.city ?? '—', sortable: true },
    { key: 'offersCount', title: L('العروض', 'Offers'), render: (r) => num(r.offersCount), sortable: true },
    { key: 'firstResponseMs', title: L('الاستجابة', 'Response'), render: (r) => duration(r.firstResponseMs), sortable: true },
    { key: 'createdAt', title: L('أُنشئ', 'Created'), render: (r) => when(r.createdAt), sortable: true },
  ]
}

export function Operations() {
  const { api } = useApp()
  const { L, lang, num } = useI18n()
  const { params } = useRoute()
  const columns = useRequestColumns()
  // No counts (a partial reading) is unknown, not zero.
  const counts = useLoad(async () => (await api.list('requests', { pageSize: 1 })).counts ?? null, [api], 10_000)
  const { status: _status, page: _page, ...rest } = params
  return (
    <>
      <div className="pipeline" role="navigation" aria-label={L('مراحل الطلب', 'Request stages')}>
        <a className={`stage ${!params.status ? 'on' : ''}`} href={href('/requests', rest)}>
          <b>{num(counts.data && Object.values(counts.data).reduce((a, b) => a + b, 0))}</b>
          {L('الكل', 'All')}
        </a>
        {statusOptions(lang).filter(([key]) => !api.live || !counts.data || counts.data[key] || params.status === key).map(([key, label]) => (
          <a key={key} className={`stage ${params.status === key ? 'on' : ''} ${ATTENTION.includes(key as never) ? 'alert' : ''}`} href={href('/requests', { ...rest, status: key })}>
            <b>{num(counts.data && (counts.data[key] ?? 0))}</b>
            {label}
          </a>
        ))}
      </div>
      <p className="muted small">{L('تتحدث القائمة تلقائيًا كل ١٠ ثوانٍ. الأعداد للنشاط الظاهر.', 'Refreshes every 10 seconds. Counts cover the visible activity.')}</p>
      <ListView
        resource="requests" path="/requests" columns={columns} defaultSort="createdAt" pollMs={10_000} rowLink={(r) => `#/requests/${r.id}`}
        filters={[
          { key: 'status', label: L('الحالة', 'Status'), options: statusOptions(lang) },
          { key: 'city', label: L('المدينة', 'City'), options: cityOptions },
          { key: 'category', label: L('المجال', 'Category'), options: categoryOptions },
        ]}
      />
    </>
  )
}

/** Priority first, then oldest problem. */
export function Urgent() {
  const { api } = useApp()
  const { L, duration, num } = useI18n()
  const { params } = useRoute()
  const state = useLoad(async () => {
    const pages = await api.list('requests', { filters: { status: ATTENTION.join(','), priority: params.priority ?? '' }, pageSize: 200, sort: 'attentionSince', dir: 'asc' })
    return { rows: urgentOrder(pages.rows), total: pages.total, more: !!pages.cursors?.next, fields: pages.fields, partial: pages.partial, stopped: pages.stopped }
  }, [api, params.priority], 10_000)
  return (
    <Gate state={state}>
      {({ rows, total, more, fields, partial, stopped }) => (
        <>
          {stopped && <ImportStopped stopped={stopped} />}
          {partial && <Partial />}
          <p className="muted" data-testid="total">
            {num(total ?? rows.length)} {partial
              ? L('معروضة من قراءة جزئية لطلبات تحتاج تدخلًا — مرتبة بالأولوية ثم بعمر المشكلة', 'shown needing action, from a partial reading — by priority, then age')
              : total === undefined
                ? L('معروضة من طلبات تحتاج تدخلًا — مرتبة بالأولوية ثم بعمر المشكلة', 'shown needing action — by priority, then age')
                : L('طلب يحتاج تدخلًا — مرتبة بالأولوية ثم بعمر المشكلة', 'need action — by priority, then age')}
            {total === undefined ? more && L('؛ وهناك غيرها لم تُعدّ', '; more were not counted') : total > rows.length && ` (${L('يظهر أقدم', 'oldest shown:')} ${num(rows.length)})`}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[L('الأولوية', 'Priority'), L('رقم الطلب', 'Request'), L('عمر المشكلة', 'Age'), L('سبب التعثر', 'Reason'), L('الإجراء المقترح', 'Suggested'), L('المسند إليه', 'Assignee')].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => (location.hash = `#/requests/${r.id}`)}>
                    <td><PriorityBadge value={r.priority} /></td>
                    <td><a href={`#/requests/${r.id}`}>{r.id}</a></td>
                    <td>{r.attentionSince ? duration(Date.now() - r.attentionSince) : '—'}</td>
                    <td>{r.stuckReason ?? '—'}</td>
                    <td>{r.suggestedAction ?? '—'}</td>
                    <td>{r.assigneeId ?? (!fields || fields.includes('assigneeId') ? L('غير مسند', 'Unassigned') : '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <div className="empty">{partial ? <NothingRead /> : L('لا يوجد ما يحتاج تدخلًا', 'Nothing needs action')}</div>}
        </>
      )}
    </Gate>
  )
}

export function useStaffOptions() {
  const { api, can, session } = useApp()
  const staff = useLoad(async () => (can('staff.view') && !session.unavailable?.recordActions ? (await api.list('staff', { pageSize: 200, filters: { active: 'true' } })).rows.filter((s) => !s.invited) : []), [api, session.role])
  return staff.data?.length ? staff.data.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` })) : [{ value: session.staffId, label: session.name }]
}

export function RequestPage({ id }: { id: string }) {
  const messageNames = useMessageNames()
  const { api, can, session } = useApp()
  const { L, lang, when, pct, usd, duration } = useI18n()
  const staff = useStaffOptions()
  const state = useLoad(() => api.request(id), [api, id], 10_000)

  /** A section nothing provides is unknown; an empty one has none. */
  const list = (name: string, rows: React.ReactNode[] | undefined) =>
    !rows ? <Missing name={name} /> : rows.length ? <ul className="plain">{rows.map((r, i) => <li key={i}>{r}</li>)}</ul> : <p className="muted">{L('لا يوجد', 'None')}</p>
  const at = (t: number | undefined) => (t ? `${when(t)} — ` : '')
  const decisions = { pending: L('بانتظار العميل', 'Pending'), approved: L('وافق', 'Approved'), rejected: L('رفض', 'Rejected') }
  const stages = { review: L('بانتظار موافقة العميل', 'Awaiting the customer'), waiting: L('بانتظار رد الجهة', 'Awaiting the partner'), confirmed: L('مؤكد', 'Confirmed'), working: L('قيد التنفيذ', 'In progress'), reported: L('أبلغت الجهة بالإنجاز', 'Reported done'), complete: L('مكتمل', 'Complete'), disputed: L('متنازع عليه', 'Disputed') }
  const actions = (r: RequestView) => {
    if (session.unavailable?.recordActions) return <p className="muted small" data-testid="read-only">{L('للقراءة فقط: لا إجراءات على السجلات في هذا الخادم بعد.', 'Read only: this server has no actions on records yet.')}</p>
    if (TERMINAL.includes(r.status)) return <p className="muted">{L('الطلب مغلق', 'Request is closed')}</p>
    const base = { targetId: r.id, expectedVersion: r.version }
    const attention = ATTENTION.includes(r.status)
    return (
      <div className="row wrap">
        {can('requests.intervene') && (
          <>
            <ActionButton spec={{ ...base, action: 'request.takeover', label: L('تدخل يدوي', 'Take over') }} />
            <ActionButton spec={{ ...base, action: 'request.assign', label: L('إسناد لموظف', 'Assign'), input: { label: L('الموظف', 'Employee'), options: staff } }} />
            {attention && <ActionButton spec={{ ...base, action: 'request.retry', label: L('إعادة المحاولة', 'Retry') }} />}
            {attention && <ActionButton spec={{ ...base, action: 'request.resolve', label: L('وسم كمكتمل', 'Mark completed') }} />}
          </>
        )}
        {can('requests.cancel') && <ActionButton spec={{ ...base, action: 'request.cancel', label: L('إلغاء الطلب', 'Cancel request'), danger: true }} />}
      </div>
    )
  }

  return (
    <Gate state={state}>
      {(r) => {
        const agreed = r.negotiations || r.approvals
          ? [...(r.negotiations ?? []).map((n) => `${when(n.at)} — ${n.text}`), ...(r.approvals ?? []).map((a) => `${at(a.at)}${a.what ?? L('موافقة', 'Approval')}: ${decisions[a.decision]}`)]
          : undefined
        const costs = r.costs?.map((c) => <>{c.category}: <bdi dir="ltr">{usd(c.amountUsd, 4)}</bdi> <Badge tone="warn">{c.basis}</Badge></>)
          ?? (r.costUsd === undefined ? undefined : [<>{L('الإجمالي', 'Total')}: <bdi dir="ltr">{usd(r.costUsd, 4)}</bdi></>])
        const customer = r.customer?.name ?? r.userId ?? '—'
        return (
          <>
            <Card title={<>{r.id} <StatusBadge status={r.status} /> <PriorityBadge value={r.priority} /></>}>
              {r.stuckReason && (
                <p className="callout">
                  <b>{L('سبب التعثر', 'Stall reason')}:</b> {r.stuckReason}
                  <br />
                  <b>{L('الإجراء المقترح', 'Suggested action')}:</b> {r.suggestedAction ?? '—'}
                </p>
              )}
              {r.detail && (
                <p className="callout" data-testid="detail-gap">
                  {r.detail === 'failed' ? L('تعذر قراءة تفاصيل الطلب من مصدرها. ما يظهر هو صف الطلب فقط.', 'The request details could not be read. Only the request row is shown.') : L('تفاصيل الطلب غير مربوطة بمصدر. ما يظهر هو صف الطلب فقط.', 'Request details have no source. Only the request row is shown.')}
                </p>
              )}
              {actions(r)}
              {STATUS_INFO[r.status].server === 'missing' && session.basis === 'demo' && <p className="muted small">{L('هذه الحالة غير مدعومة في الخادم بعد (انظر API_REQUIREMENTS).', 'This state is not supported by the server yet.')}</p>}
            </Card>
            <div className="grid two">
              <Card title={L('العميل والاحتياج', 'Customer and need')}>
                <Facts items={[
                  [L('العميل', 'Customer'), r.userId && can('users.view') ? <a href={`#/users/${r.userId}`}>{customer}</a> : customer],
                  [L('الهاتف', 'Phone'), <bdi dir="ltr">{r.customer?.phone ?? '—'}</bdi>],
                  [L('الاحتياج الأصلي', 'Original need'), r.need ?? '—'],
                  [L('المدينة', 'City'), r.city ?? '—'],
                  [L('اللغة', 'Language'), r.language ? languageLabel(r.language) : '—'],
                  [L('المسند إليه', 'Assignee'), r.assigneeId ?? '—'],
                  [L('محاولات الإعادة', 'Retries'), r.retries ?? '—'],
                  [L('أُنشئ', 'Created'), when(r.createdAt)],
                ]} />
              </Card>
              <Card title={L('ما فهمه الذكاء', 'What the AI understood')}>
                {r.understanding ? (
                  <Facts items={[
                    [L('الهدف', 'Goal'), r.understanding.goal],
                    [L('المدينة', 'City'), r.understanding.city],
                    [L('الميزانية', 'Budget'), r.understanding.budget ?? '—'],
                    [L('الثقة', 'Confidence'), pct(r.understanding.confidence)],
                    [L('زمن أول رد', 'First response'), duration(r.firstResponseMs)],
                  ]} />
                ) : <Missing name="understanding" />}
              </Card>
              <Card title={L('نتائج البحث', 'Search results')}>{list('searches', r.searches?.map((s) => `${when(s.at)} — ${s.query}: ${s.results}`))}</Card>
              <Card title={L('الجهات وحالة وصول الرسائل', 'Contacts and delivery')}>
                {list('contacts', r.contacts?.map((c) => <>{c.partnerName ?? L('جهة', 'Partner')} {c.status && <Badge tone={c.status === 'delivered' || c.status === 'read' ? 'ok' : 'warn'}>{messageNames[c.status]}</Badge>} <span className="muted">{when(c.at)}</span></>))}
                <p className="muted small">{L('accepted = قبلها المزود ولم يتأكد وصولها. delivered = وصلت للجهاز.', 'accepted = taken by the provider, not confirmed on the device.')}</p>
              </Card>
              <Card title={L('العروض', 'Offers')}>
                {list('offers', r.offers?.map((o) => [
                  o.partnerName && `${o.partnerName}: `, `${o.price} ${o.currency}`, o.kind === 'visit' && ` (${L('رسوم زيارة', 'visit fee')})`,
                  o.note && ` — ${o.note}`, o.slot && ` — ${o.slot}`, o.withdrawn && ` (${L('مسحوب', 'withdrawn')})`,
                ].filter(Boolean).join('')))}
              </Card>
              <Card title={L('المفاوضات والموافقات', 'Negotiation and approvals')}>{list('negotiations', agreed)}</Card>
              <Card title={L('المواعيد', 'Appointments')}>{list('appointments', r.appointments?.map((a) => [a.what, a.stage && stages[a.stage], a.at && when(a.at)].filter(Boolean).join(' — ')))}</Card>
              <Card title={L('الأخطاء', 'Errors')}>{list('errors', r.errors?.map((e) => `${at(e.at)}${e.text ?? e.code}`))}</Card>
              <Card title={L('التكلفة', 'Cost')}>
                {can('finance.view') ? list('costs', costs) : <p className="muted">{L('لا تملك صلاحية عرض التكلفة', 'No permission to view costs')}</p>}
              </Card>
              <Card title={L('السجل الزمني', 'Timeline')}>
                {r.timeline ? (
                  <>
                    <ol className="timeline">
                      {r.timeline.map((e, i) => (
                        <li key={i} className={e.kind}>
                          <time>{when(e.at)}</time> {e.text}
                        </li>
                      ))}
                    </ol>
                    <p className="muted small">{lang === 'ar' ? 'أحداث الموظفين تظهر هنا من سجل التدقيق.' : 'Staff events come from the audit log.'}</p>
                  </>
                ) : <Missing name="timeline" />}
              </Card>
            </div>
          </>
        )
      }}
    </Gate>
  )
}
