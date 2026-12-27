import type { CostCategory } from '../../../../../shared/contracts/admin/index.js'
import { DAY, perDay, rowsOf, startOfDay } from '../lib/metrics.js'
import { useI18n } from '../lib/i18n.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Facts, Gate } from '../ui/base.js'
import { Columns } from '../ui/charts.js'
import { ListView } from '../ui/list.js'

export function useCategoryNames(): Record<CostCategory, string> {
  const { L } = useI18n()
  return { openai: 'OpenAI', whatsapp: L('واتساب', 'WhatsApp'), search: L('البحث', 'Search'), calls: L('المكالمات', 'Calls'), hosting: L('الاستضافة', 'Hosting') }
}

export function Finance() {
  const { api, can, session } = useApp()
  const { L, usd, when, num } = useI18n()
  const names = useCategoryNames()
  const state = useLoad(async () => {
    const budgets = (await api.list('budgets')).rows
    const s = await api.records()
    const since = startOfDay(Date.now()) - 29 * DAY
    const costs = rowsOf(s.costs, since).filter((c) => c.at >= since)
    // Per-request figures need the requests too; without them they stay blank.
    const requests = s.requests.state === 'ok' && s.requests.since <= since ? s.requests.rows.filter((r) => r.createdAt >= since) : undefined
    return { budgets, since, recent: costs, requests }
  }, [api])
  return (
    <Gate state={state}>
      {({ budgets, since, recent, requests }) => {
        const total = recent.reduce((a, c) => a + c.amountUsd, 0)
        const users = new Set(requests?.map((r) => r.userId)).size
        return (
          <>
            <p className="callout">{session.basis === 'demo' && L('كل المبالغ هنا تجريبية وليست فواتير. ', 'All amounts are demo, not invoices. ')}{L('«فعلي» = من فاتورة أو واجهة المزود، «تقديري» = محسوب من الاستخدام × سعر معلن. لا توجد أي عملية دفع أو خصم.', 'Actual = provider bill; estimated = usage × list price. No payments happen here.')}</p>
            <div className="kpis">
              {[[L('تكلفة ٣٠ يومًا', '30-day cost'), usd(total)], [L('تكلفة الطلب الواحد', 'Per request'), usd(requests?.length ? total / requests.length : null, 3)], [L('تكلفة المستخدم الواحد', 'Per active user'), usd(users ? total / users : null, 3)], [L('طلبات الفترة', 'Requests'), num(requests?.length)]].map(([label, value]) => (
                <div className="kpi" key={label}><span className="muted">{label}</span><strong>{value}</strong></div>
              ))}
            </div>
            <Card title={L('التكلفة اليومية', 'Daily cost')}>
              <Columns format={(n) => usd(n)} points={perDay(recent.map((c) => ({ at: c.at, value: c.amountUsd })), { from: since, to: Date.now() + 1 }).map((d) => ({ label: new Date(d.day).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }), value: d.value }))} />
            </Card>
            <Card title={L('الميزانيات وحدود الإنفاق (٣٠ يومًا)', 'Budgets (30 days)')}>
              <div className="scroll">
                <table>
                  <thead><tr>{[L('البند', 'Item'), L('المصروف', 'Spent'), L('الحد', 'Limit'), L('الاستهلاك', 'Used'), L('المصدر', 'Basis'), ''].map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
                  <tbody>
                    {budgets.map((b) => {
                      const spent = recent.filter((c) => c.category === b.category).reduce((a, c) => a + c.amountUsd, 0)
                      const used = spent / b.monthlyUsd
                      return (
                        <tr key={b.category}>
                          <td>{names[b.category]}</td>
                          <td>{usd(spent)}</td>
                          <td>{usd(b.monthlyUsd)}</td>
                          <td><Badge tone={used > 1 ? 'bad' : used > 0.8 ? 'warn' : 'ok'}>{Math.round(used * 100)}%</Badge></td>
                          <td>{[...new Set(recent.filter((c) => c.category === b.category).map((c) => c.basis))].map((basis) => <Badge key={basis} tone="warn">{basis === 'actual' ? L('فعلي', 'actual') : basis === 'estimated' ? L('تقديري', 'estimated') : 'demo'}</Badge>)}</td>
                          <td>{can('finance.budgets') && <ActionButton spec={{ action: 'budget.set', targetId: b.category, expectedVersion: b.version, label: L('تعديل الحد', 'Edit limit'), input: { label: L('الحد الشهري بالدولار', 'Monthly limit USD') } }} />}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card title={L('الإيرادات والربحية (مستقبلية)', 'Revenue and profitability (future)')}>
              <Facts items={[L('اشتراكات الشركاء', 'Partner subscriptions'), L('العمولات', 'Commissions'), L('الخدمات الإضافية', 'Paid extras'), L('الربحية', 'Profitability')].map((x) => [x, <Badge key={x}>{L('غير مفعّل — لا مصدر', 'Not enabled — no source')}</Badge>])} />
            </Card>
            <Card title={L('مصدر كل مبلغ', 'Where every amount comes from')}>
              <ListView
                resource="costs" path="/finance" defaultSort="at"
                filters={[{ key: 'category', label: L('البند', 'Item'), options: Object.entries(names) }]}
                columns={[
                  { key: 'at', title: L('التاريخ', 'Date'), render: (c) => when(c.at), sortable: true },
                  { key: 'category', title: L('البند', 'Item'), render: (c) => names[c.category] },
                  { key: 'amountUsd', title: L('المبلغ', 'Amount'), render: (c) => usd(c.amountUsd), sortable: true },
                  { key: 'basis', title: L('النوع', 'Basis'), render: (c) => <Badge tone="warn">{c.basis}</Badge> },
                  { key: 'source', title: L('المصدر', 'Source'), render: (c) => c.source },
                ]}
              />
            </Card>
          </>
        )
      }}
    </Gate>
  )
}
