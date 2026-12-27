import type { Ticket } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { href } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Facts, Gate } from '../ui/base.js'
import { Bars } from '../ui/charts.js'
import { ListView } from '../ui/list.js'
import { PriorityBadge, useStaffOptions } from './requests.js'

function useTicketNames() {
  const { L } = useI18n()
  return {
    kind: { support: L('دعم', 'Support'), complaint: L('شكوى', 'Complaint'), appeal: L('اعتراض', 'Appeal') },
    status: { open: L('مفتوحة', 'Open'), pending: L('قيد المعالجة', 'Pending'), resolved: L('محلولة', 'Resolved') },
  }
}

export function Support() {
  const { api } = useApp()
  const { L, num, duration } = useI18n()
  const names = useTicketNames()
  const state = useLoad(async () => {
    const all: Ticket[] = []
    for (let page = 1; ; page++) {
      const r = await api.list('tickets', { page, pageSize: 200 })
      all.push(...r.rows)
      if (r.total === undefined || all.length >= r.total) return all
    }
  }, [api])
  const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)
  return (
    <>
      <Gate state={state}>
        {(tickets) => {
          const causes = new Map<string, number>()
          for (const t of tickets) causes.set(t.cause, (causes.get(t.cause) ?? 0) + 1)
          return (
            <>
              <div className="kpis">
                {[
                  [L('تذاكر مفتوحة', 'Open'), num(tickets.filter((t) => t.status !== 'resolved').length), href('/support', { status: 'open,pending' })],
                  [L('متوسط أول رد', 'Avg first response'), duration(avg(tickets.filter((t) => t.firstResponseAt).map((t) => t.firstResponseAt! - t.createdAt))), href('/support')],
                  [L('متوسط زمن المعالجة', 'Avg resolution'), duration(avg(tickets.filter((t) => t.resolvedAt).map((t) => t.resolvedAt! - t.createdAt))), href('/support', { status: 'resolved' })],
                  [L('متوسط تقييم المعالجة', 'Avg rating'), num(avg(tickets.filter((t) => t.rating).map((t) => t.rating!))), href('/support', { sort: 'rating', dir: 'asc' })],
                ].map(([label, value, link]) => <a className="kpi" key={label} href={link}><span className="muted">{label}</span><strong>{value}</strong></a>)}
              </div>
              <Card title={L('المشاكل المتكررة وأسباب عدم الرضا', 'Recurring causes')}>
                <Bars format={num} points={[...causes].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, link: href('/support', { cause: label }) }))} />
              </Card>
            </>
          )
        }}
      </Gate>
      <ListView
        resource="tickets" path="/support" defaultSort="createdAt" rowLink={(t) => `#/support/${t.id}`}
        filters={[
          { key: 'status', label: L('الحالة', 'Status'), options: Object.entries(names.status) },
          { key: 'kind', label: L('النوع', 'Kind'), options: Object.entries(names.kind) },
          { key: 'priority', label: L('الأولوية', 'Priority'), options: [['critical', L('حرج', 'Critical')], ['high', L('عالٍ', 'High')], ['normal', L('عادي', 'Normal')], ['low', L('منخفض', 'Low')]] },
        ]}
        columns={[
          { key: 'id', title: L('التذكرة', 'Ticket'), render: (t) => t.id },
          { key: 'kind', title: L('النوع', 'Kind'), render: (t) => names.kind[t.kind] },
          { key: 'priority', title: L('الأولوية', 'Priority'), render: (t) => <PriorityBadge value={t.priority} /> },
          { key: 'status', title: L('الحالة', 'Status'), render: (t) => names.status[t.status] },
          { key: 'cause', title: L('السبب', 'Cause'), render: (t) => t.cause },
          { key: 'assigneeId', title: L('المسند إليه', 'Assignee'), render: (t) => t.assigneeId ?? '—' },
          { key: 'createdAt', title: L('فُتحت', 'Opened'), render: (t) => <TicketWhen at={t.createdAt} />, sortable: true },
        ]}
      />
    </>
  )
}

function TicketWhen({ at }: { at: number }) {
  return <>{useI18n().when(at)}</>
}

export function TicketPage({ id }: { id: string }) {
  const { api, can } = useApp()
  const { L, when, num } = useI18n()
  const names = useTicketNames()
  const staff = useStaffOptions()
  const state = useLoad(async () => (await api.list('tickets', { filters: { id } })).rows[0] ?? null, [api, id])
  return (
    <Gate state={state}>
      {(t) => {
        if (!t) return <div className="empty">{L('التذكرة غير موجودة', 'Ticket not found')}</div>
        const base = { targetId: t.id, expectedVersion: t.version }
        return (
          <div className="grid two">
            <Card title={<>{t.id} <Badge tone={t.status === 'resolved' ? 'ok' : 'warn'}>{names.status[t.status]}</Badge></>}>
              <Facts items={[
                [L('النوع', 'Kind'), names.kind[t.kind]],
                [L('الأولوية', 'Priority'), <PriorityBadge key="p" value={t.priority} />],
                [L('السبب', 'Cause'), t.cause],
                [L('الطلب', 'Request'), t.requestId ? <a href={`#/requests/${t.requestId}`}>{t.requestId}</a> : '—'],
                [L('المستخدم', 'User'), <a key="u" href={`#/users/${t.subjectId}`}>{t.subjectId}</a>],
                [L('المسند إليه', 'Assignee'), t.assigneeId ?? '—'],
                [L('التقييم', 'Rating'), num(t.rating)],
              ]} />
              {can('support.manage') && t.status !== 'resolved' && (
                <div className="row wrap">
                  <ActionButton spec={{ ...base, action: 'ticket.assign', label: L('إسناد', 'Assign'), input: { label: L('الموظف', 'Employee'), options: staff } }} />
                  <ActionButton spec={{ ...base, action: 'ticket.note', label: L('إضافة متابعة', 'Add note'), input: { label: L('نص المتابعة', 'Note') } }} />
                  <ActionButton spec={{ ...base, action: 'ticket.resolve', label: L('إغلاق كمحلولة', 'Resolve') }} />
                </div>
              )}
            </Card>
            <Card title={L('سجل التواصل', 'Communication log')}>
              <ol className="timeline">{t.log.map((e, i) => <li key={i}><time>{when(e.at)}</time> <b>{e.by}</b>: {e.text}</li>)}</ol>
            </Card>
          </div>
        )
      }}
    </Gate>
  )
}
