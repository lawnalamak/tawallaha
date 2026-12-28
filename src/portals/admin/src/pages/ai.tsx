import { useState } from 'react'
import { ApiError, languageLabel, type AiOutcome, type ApiErrorCode, type PlaygroundResult } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { aiStats, type AiStats, rowsOf } from '../lib/metrics.js'
import { useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Gate, useErrorText } from '../ui/base.js'
import { ListView } from '../ui/list.js'

export function useOutcomes(): Record<AiOutcome, string> {
  const { L } = useI18n()
  return { ok: L('ناجح', 'OK'), not_understood: L('عدم فهم', 'Not understood'), wrong_answer: L('إجابة خاطئة', 'Wrong answer'), unproven_claim: L('ادعاء تنفيذ بلا دليل', 'Unproven claim'), failed: L('فشل', 'Failed'), handoff: L('حُوّل لموظف', 'Handoff') }
}

function StatsTable({ title, rows }: { title: string; rows: AiStats[] }) {
  const { L, num, pct, usd, duration } = useI18n()
  const heads = [title, L('الاستخدام', 'Calls'), L('النجاح', 'Success'), L('عدم فهم', 'Not und.'), L('خاطئة', 'Wrong'), L('ادعاء', 'Claim'), L('فشل', 'Failed'), L('تحويل', 'Handoff'), L('الزمن', 'Latency'), L('التوكنات', 'Tokens'), L('لكل طلب', 'Per request'), L('لكل مستخدم', 'Per user'), L('التقييم', 'Rating')]
  return (
    <div className="scroll">
      <table>
        <thead><tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.key}>
              {[s.key, num(s.calls), pct(s.okRate), num(s.notUnderstood), num(s.wrong), num(s.unproven), num(s.failed), num(s.handoff), duration(s.latencyMs), num(s.tokens), usd(s.costPerRequest, 4), usd(s.costPerUser, 4), num(s.rating)].map((v, i) => <td key={i} data-label={heads[i]}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Playground() {
  const { api, can, session } = useApp()
  const { L } = useI18n()
  const text = useErrorText()
  const [message, setMessage] = useState('')
  const [results, setResults] = useState<PlaygroundResult[]>()
  const [error, setError] = useState<ApiErrorCode>()
  if (!can('ai.playground')) return null
  const run = () => {
    setError(undefined)
    api.playground(message, ['v1', 'v2']).then(setResults, (e: unknown) => setError(e instanceof ApiError ? e.code : 'server'))
  }
  return (
    <Card title={L('مختبر الرسائل التجريبية', 'Test playground')}>
      <p className="muted">{session.basis === 'demo' ? L('لا تُرسل أي رسالة لأي عميل. في الوضع التجريبي لا يُستدعى أي نموذج: النتائج محاكاة لشاشة المقارنة فقط.', 'Nothing is sent to anyone. In demo mode no model is called: results are simulated.') : L('لا تُرسل أي رسالة لأي عميل.', 'Nothing is sent to anyone.')}</p>
      <textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} aria-label={L('رسالة تجريبية', 'Test message')} placeholder={L('اكتب رسالة تجريبية (بدون بيانات عملاء حقيقيين)', 'Type a test message (no real customer data)')} />
      <button className="primary" disabled={!message.trim()} onClick={run}>{L('قارن الإصدارين', 'Compare versions')}</button>
      {error && <p className="error">{text(error)}</p>}
      <div className="grid two">
        {results?.map((r) => (
          <div key={r.version} className="callout">
            <b>{r.version}</b> {r.simulated && <Badge tone="warn">{L('محاكاة', 'Simulated')}</Badge>}
            <p>{r.reply}</p>
            <small className="muted">{L('النية', 'Intent')}: {r.intent}</small>
          </div>
        ))}
      </div>
    </Card>
  )
}

export function AiPage() {
  const { api } = useApp()
  const { L, usd, duration, when, num } = useI18n()
  const outcomes = useOutcomes()
  const { params } = useRoute()
  const state = useLoad(async () => rowsOf((await api.records()).aiCalls), [api])
  // The list permission is checked first so a role without AI access sees nothing from the shared snapshot.
  const access = useLoad(() => api.list('aiCalls', { pageSize: 1 }), [api])
  return (
    <Gate state={access}>
      {() => (
        <>
          <Gate state={state}>
            {(calls) => (
              <>
                <Card title={L('مقارنة إصدارات التعليمات', 'Prompt version comparison')}><StatsTable title={L('الإصدار', 'Version')} rows={aiStats(calls, (c) => c.promptVersion)} /></Card>
                <Card title={L('النماذج المستخدمة', 'Models')}><StatsTable title={L('النموذج', 'Model')} rows={aiStats(calls, (c) => c.model)} /></Card>
                <Card title={L('أداء اللغات واللهجات', 'Languages and dialects')}><StatsTable title={L('اللغة / اللهجة', 'Language / dialect')} rows={aiStats(calls, (c) => (c.dialect === '-' ? languageLabel(c.language) : `${languageLabel(c.language)} — ${c.dialect}`))} /></Card>
              </>
            )}
          </Gate>
          <Card title={L('نتائج الاختبارات', 'Test results')}>
            <p><Badge tone="warn">{L('غير مقاس', 'Not measured')}</Badge> {L('لا يوجد مصدر متصل لنتائج تقييم نموذج حقيقي. لا تُعرض أي نسبة دقة هنا.', 'No source for live-model evaluation results; no accuracy figure is shown.')}</p>
          </Card>
          <Playground />
          <Card title={L('سجل الاستدعاءات', 'Call log')}>
            <p className="muted small">{L('لا تُعرض مفاتيح ولا تفكير داخلي للنماذج.', 'No secrets or model reasoning are exposed.')}</p>
            <ListView
              resource="aiCalls" path="/ai" defaultSort="at" key={params.outcome ?? ''}
              filters={[
                { key: 'outcome', label: L('النتيجة', 'Outcome'), options: Object.entries(outcomes) },
                { key: 'promptVersion', label: L('الإصدار', 'Version'), options: [['v1', 'v1'], ['v2', 'v2']] },
              ]}
              columns={[
                { key: 'requestId', title: L('الطلب', 'Request'), render: (c) => <a href={`#/requests/${c.requestId}`}>{c.requestId}</a> },
                { key: 'outcome', title: L('النتيجة', 'Outcome'), render: (c) => <Badge tone={c.outcome === 'ok' ? 'ok' : c.outcome === 'handoff' ? 'warn' : 'bad'}>{outcomes[c.outcome]}</Badge> },
                { key: 'promptVersion', title: L('الإصدار', 'Version'), render: (c) => c.promptVersion },
                { key: 'dialect', title: L('اللهجة', 'Dialect'), render: (c) => c.dialect },
                { key: 'latencyMs', title: L('الزمن', 'Latency'), render: (c) => duration(c.latencyMs), sortable: true },
                { key: 'tokensIn', title: L('التوكنات', 'Tokens'), render: (c) => num(c.tokensIn + c.tokensOut) },
                { key: 'costUsd', title: L('التكلفة', 'Cost'), render: (c) => usd(c.costUsd, 4), sortable: true },
                { key: 'userRating', title: L('تقييم المستخدم', 'Rating'), render: (c) => num(c.userRating), sortable: true },
                { key: 'at', title: L('الوقت', 'Time'), render: (c) => when(c.at), sortable: true },
              ]}
            />
          </Card>
        </>
      )}
    </Gate>
  )
}
