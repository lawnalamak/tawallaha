import { rowsOf } from '../lib/metrics.js'
import { MESSAGE_STATUSES, type MessageStatus } from '../../../../../shared/contracts/admin/index.js'
import { percentile } from '../lib/metrics.js'
import { useI18n } from '../lib/i18n.js'
import { href } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Facts, Gate, useMessageNames } from '../ui/base.js'
import { Bars } from '../ui/charts.js'
import { ListView } from '../ui/list.js'

export function Comms() {
  const { api, can, session } = useApp()
  const { L, num, pct, usd, duration, when } = useI18n()
  const names = useMessageNames()
  const state = useLoad(async () => ({ messages: rowsOf((await api.records()).messages), system: await api.system() }), [api], 30_000)
  const access = useLoad(() => api.list('messages', { pageSize: 1 }), [api])
  return (
    <Gate state={access}>
      {() => (
        <>
          <Gate state={state}>
            {({ messages, system }) => {
              const count = (s: MessageStatus) => messages.filter((m) => m.status === s).length
              const outbound = messages.filter((m) => m.direction === 'out')
              const reached = count('delivered') + count('read')
              const delays = outbound.map((m) => m.delayMs)
              const failures = new Map<string, number>()
              for (const m of outbound) if (m.failure) failures.set(m.failure, (failures.get(m.failure) ?? 0) + 1)
              return (
                <>
                  <div className="kpis">
                    {MESSAGE_STATUSES.map((s) => (
                      <a className="kpi" key={s} href={href('/comms', { status: s })}>
                        <span className="muted">{names[s]}</span>
                        <strong>{num(count(s))}</strong>
                      </a>
                    ))}
                  </div>
                  <p className="muted small">{L('الحالة هي أحدث حالة لكل رسالة. «مقبولة» و«مرسلة» لا تعنيان الوصول للجهاز.', 'Status is the latest per message. Accepted and sent do not mean delivered.')}</p>
                  <div className="grid two">
                    <Card title={L('الوصول والتأخير', 'Delivery and delay')}>
                      <Facts items={[
                        [L('الصادرة', 'Outbound'), num(outbound.length)],
                        [L('الواردة', 'Inbound'), num(count('received'))],
                        [L('وصلت فعليًا للجهاز', 'Confirmed on device'), pct(outbound.length ? reached / outbound.length : null)],
                        [L('وسيط التأخير', 'Median delay'), duration(percentile(delays, 0.5))],
                        [L('تأخير ٩٥٪', 'p95 delay'), duration(percentile(delays, 0.95))],
                        [L('تكلفة الرسائل', 'Message cost'), can('finance.view') ? <>{usd(outbound.reduce((a, m) => a + m.costUsd, 0))} {session.basis === 'demo' && <Badge tone="warn">demo</Badge>}</> : L('غير مصرح', 'Restricted')],
                        [L('الرسائل والمكالمات الصوتية', 'Voice messages and calls'), num(messages.filter((m) => m.channel === 'voice').length)],
                      ]} />
                    </Card>
                    <Card title={L('أسباب الفشل', 'Failure reasons')}>
                      <Bars format={num} points={[...failures].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, link: href('/comms', { status: 'failed', q: label }) }))} />
                    </Card>
                  </div>
                  <Card title={L('القنوات والتكاملات', 'Channels and integrations')}>
                    <ul className="plain">
                      {system.components.filter((c) => c.kind === 'integration').map((c) => (
                        <li key={c.name}><Badge tone={c.state === 'ok' ? 'ok' : c.state === 'down' ? 'bad' : 'warn'}>{c.state}</Badge> {c.name} <span className="muted">{c.detail}</span></li>
                      ))}
                    </ul>
                  </Card>
                </>
              )
            }}
          </Gate>
          <Card title={L('سجل الرسائل (بدون المحتوى)', 'Message log (no content)')}>
            <ListView
              resource="messages" path="/comms" defaultSort="at"
              filters={[{ key: 'status', label: L('الحالة', 'Status'), options: MESSAGE_STATUSES.map((s) => [s, names[s]]) }]}
              columns={[
                { key: 'requestId', title: L('الطلب', 'Request'), render: (m) => <a href={`#/requests/${m.requestId}`}>{m.requestId}</a> },
                { key: 'direction', title: L('الاتجاه', 'Direction'), render: (m) => (m.direction === 'in' ? L('واردة', 'In') : L('صادرة', 'Out')) },
                { key: 'status', title: L('الحالة', 'Status'), render: (m) => <Badge tone={m.status === 'failed' ? 'bad' : m.status === 'delivered' || m.status === 'read' ? 'ok' : 'info'}>{names[m.status]}</Badge> },
                { key: 'failure', title: L('سبب الفشل', 'Failure'), render: (m) => m.failure ?? '—' },
                { key: 'delayMs', title: L('التأخير', 'Delay'), render: (m) => duration(m.delayMs), sortable: true },
                { key: 'at', title: L('الوقت', 'Time'), render: (m) => when(m.at), sortable: true },
              ]}
            />
          </Card>
        </>
      )}
    </Gate>
  )
}
