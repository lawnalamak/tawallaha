import { useState } from 'react'
import { ApiError, type PbxInput, type PbxView, type Callback } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Gate } from '../ui/base.js'
import { useVoice, VoiceStatus } from '../voice.js'

export function Switchboard() {
  const { api, can, session } = useApp()
  const { L } = useI18n()
  if (!api.switchboard || session.basis !== 'actual' || !can('partners.view') || !can('requests.view') || !can('comms.view'))
    return <div className="empty">{L('السنترال غير متاح لهذا الحساب','PBX unavailable for this account')}</div>
  return <Board/>
}

function Board() {
  const { api, refresh } = useApp()
  const { L, when } = useI18n()
  const state = useLoad(() => api.switchboard!(), [api], 15000)
  const { params } = useRoute()
  return <Gate state={state}>{data => <>
    <div className="row between wrap">
      <div className="row wrap">
        <Badge tone={data.voice.state === 'online' ? 'ok' : 'bad'}>{data.voice.state === 'online'
          ? L('صوت البوابة متاح','Portal voice online') : L('تعذّر الاتصال بالبوابة','Portal voice unavailable')}</Badge>
        <span className="muted small">{L('خط الهاتف غير مربوط','Phone line not connected')}</span>
      </div>
      <button onClick={refresh} disabled={state.loading}>{L('تحديث','Refresh')} · {when(data.at)}</button>
    </div>
    <Desk key={JSON.stringify(params)} data={data} />
  </>}</Gate>
}

function Desk({ data }: { data: PbxView }) {
  const { api, refresh, can } = useApp()
  const { L, num, when, lang } = useI18n()
  const { params } = useRoute()
  const [partner, select] = useState(params.partner ?? '')
  const [request, link] = useState(params.request ?? '')
  const [search, filter] = useState('')
  const [date, schedule] = useState('')
  const [tab, show] = useState<'due'|'next'|'history'>('due')
  const [busy, lock] = useState(false)
  const [notice, inform] = useState('')
  const line = useVoice()
  const edit = can('requests.intervene')
  const ready = data.voice.ready ?? []
  const names = new Map(data.partners.map(p => [p.id, p.name || (p.phone ?? p.id.slice(-8))]))
  const current = data.partners.find(p => p.id === partner)
  const valid = current && current.status !== 'suspended' && current.status !== 'rejected'
  const matching = data.partners.filter(p => !search || [p.name,p.phone,p.city,p.id,...p.services ?? []].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const active = data.items.filter(i => i.stage === 'working' || i.stage === 'waiting')
  const due = active.filter(i => i.due <= data.at)
  const past = data.items.filter(i => i.stage === 'done' || i.stage === 'cancelled').sort((a,b) => b.updated-a.updated)
  const later = active.filter(i => i.due > data.at)
  const listed = tab === 'due' ? due : tab === 'next' ? later : past
  const status = { working:L('قيد المتابعة','In progress'), waiting:L('بانتظار المتابعة','Waiting'), done:L('تمت المتابعة','Done'), cancelled:L('ملغاة','Cancelled') }
  const call = api.switchboardAction!
  async function act(input:PbxInput) {
    lock(true)
    inform('')
    try {
      await call(input)
      inform(L('حُفظت المتابعة','Follow-up saved'))
      if (input.due) show(input.due > Date.now() ? 'next' : 'due')
      if (input.action === 'create') schedule('')
    } catch (e) {
      inform(e instanceof ApiError && e.code === 'conflict'
        ? L('المتابعة موجودة أو عدّلها موظف آخر. راجع القائمة.','Already scheduled or edited by someone else. Check the queue.')
        : L('لم تُحفظ المتابعة. تحقق من الشريك والطلب والموعد ثم أعد المحاولة.','Not saved. Check the partner, request and date, then retry.'))
    } finally { lock(false); refresh() }
  }
  const update = (c:Callback, action:string, due?:number) => act({id:c.id, revision:c.revision, action, due})
  const choose = (c:Callback) => { select(c.partner); link(c.request ?? ''); filter(''); inform('') }
  const who = (pid:string) => names.has(pid) ? <a href={'#/partners/'+pid}><bdi>{names.get(pid)}</bdi></a> : L('الشريك خارج السجل الحالي','Partner outside this view')
  return <>
    <div className="kpis">
      <div className="kpi">{L('متاحون للاتصال','Available to call')}<strong>{data.voice.state === 'online' ? num(ready.length) : '—'}</strong></div>
      <button className="kpi" onClick={() => show('due')}>{L('مستحقة الآن','Due now')}<strong>{num(due.length)}</strong></button>
      <button className="kpi" onClick={() => show('next')}>{L('مواعيد قادمة','Upcoming')}<strong>{num(later.length)}</strong></button>
      <div className="kpi">{L('مكالمات متصلة في السجل','Connected in log')}<strong>{num(data.calls.filter(c => c.connected).length)}</strong></div>
    </div>
    <div className="grid two">
      <Card title={L('الاتصال بشريك','Call a partner')} aside={<a href="#/partners">{L('دليل الشركاء','Directory')}</a>}>
        <div style={{display:'grid',gap:12,minWidth:0}}>
          <input type="search" aria-label={L('البحث عن شريك','Search partners')} placeholder={L('الاسم، المدينة أو آخر ٤ أرقام','Name, city or last 4 digits')}
            value={search} disabled={line.active} onChange={e => { filter(e.target.value); select('') }}/>
          {matching.length > 0 && !current && <div className="row wrap">{matching.slice(0,5).map(p =>
            <button className="chip" key={p.id} disabled={line.active} onClick={() => select(p.id)}><bdi>{names.get(p.id)}</bdi> · {p.city} · {ready.includes(p.id)?L('متاح','Online'):L('غير متاح','Offline')}</button>)}</div>}
          <label>{L('الشريك','Partner')}
            <select style={{width:'100%'}} value={partner} disabled={line.active} onChange={e => { select(e.target.value); inform('') }}>
              <option value="">{L('اختر شريكًا','Select a partner')} ({num(matching.length)})</option>
              {matching.map(p => <option key={p.id} value={p.id}>{[names.get(p.id),p.city,ready.includes(p.id)?L('متاح','Online'):L('غير متاح','Offline')].filter(Boolean).join(' · ')}</option>)}
            </select>
          </label>
          {current && <div className="row wrap">{who(current.id)} {current.name && <bdi>{current.phone}</bdi>} {current.city}
            <span>{ready.includes(current.id) ? L('جاهز للرد','Ready') : L('الاستقبال مغلق','Not receiving')}</span></div>}
          <div className="callout small">
            {L('يفتح الشريك بوابته ويختار «استقبال مكالمة من تولاها». عند الرد يتصل المتصفحان مباشرة وقد يظهر عنوان الشبكة للطرف الآخر.',
              'The partner opens the portal and selects Receive a Tawallaha call. Answering connects browsers directly and can reveal IP addresses.')}
          </div>
          <VoiceStatus line={line} ar={lang === 'ar'} />
          {edit && !line.active && <button className="primary" disabled={!valid || !ready.includes(partner)}
            onClick={() => line.open(input => call({ ...input, partner }),true)}>{L('اتصال صوتي عبر البوابة','Call via portal')}</button>}
          {edit && <>
            <label>{L('ربط بطلب اختياري','Optional request')}
              <select style={{width:'100%'}} value={request} onChange={e => link(e.target.value)}>
                <option value="">{L('بدون طلب','No request')}</option>
                {request && !data.requests.some(r => r.id === request) && <option value={request}>{request.slice(-8)}</option>}
                {data.requests.map(r => <option key={r.id} value={r.id}>{r.id.slice(-8)} · {r.city} {when(r.createdAt)}</option>)}
              </select>
            </label>
            {data.requestError && <span role="alert">{L('تعذّرت قراءة الطلبات','Requests unavailable')}</span>}
            {request && <a href={'#/requests/'+encodeURIComponent(request)}>{L('عرض الطلب','View request')} <bdi>{request.slice(-8)}</bdi></a>}
            <label>{L('موعد المتابعة بالتوقيت المحلي','Follow-up in local time')}
              <input style={{width:'100%',boxSizing:'border-box'}} type="datetime-local" value={date} onChange={e => schedule(e.target.value)}/>
            </label>
            <button disabled={busy || !valid} onClick={() => act({action:'create',partner,request:request || undefined,due:date ? new Date(date).getTime() : Date.now()})}>
              {date ? L('حفظ الموعد','Schedule') : L('إضافة للمتابعة الآن','Add to queue now')}</button>
            <span className="muted small">{L('الموعد تذكير داخلي ولا يبدأ مكالمة تلقائية.','Reminders are internal. They never dial automatically.')}</span>
          </>}
          {data.incomplete && <span className="small muted">{L('السجلات المعروضة جزئية. افتح الطلب من العمليات لربطه.','Partial results. Open a request in Operations to link it.')}</span>}
        </div>
      </Card>
      <div>
        <Card title={L('قائمة المتابعة','Follow-up queue')}>
          <div className="row wrap">{(['due','next','history'] as const).map(t =>
            <button key={t} aria-pressed={t === tab} className={'chip'+(t===tab?' on':'')} onClick={() => show(t)}>
              {t==='due'?L('الآن','Due'):t==='next'?L('القادمة','Upcoming'):L('المغلقة','Closed')}</button>)}</div>
          <p role="status">{notice}</p>
          {!listed.length && <p className="muted">{L('لا توجد متابعات هنا.','No follow-ups here.')}</p>}
          {listed.map(c => <div className="callout" key={c.id} style={{marginTop:10}}>
            <div className="row between wrap">{who(c.partner)}<span>{status[c.stage]}</span></div>
            <p>{when(c.due)} {c.request && <a href={'#/requests/'+c.request}>{L('طلب','Request')} <bdi>{c.request.slice(-8)}</bdi></a>}</p>
            {edit && tab !== 'history' && <div className="row wrap">
              <button disabled={line.active} onClick={() => choose(c)}>{L('اختيار','Select')}</button>
              {c.stage==='waiting' && <button disabled={busy} onClick={() => update(c,'claim')}>{L('بدء المتابعة','Start')}</button>}
              <button disabled={busy} onClick={() => update(c,'defer',Math.max(Date.now(),c.due)+1800000)}>{L('تأجيل ٣٠ دقيقة','Defer 30 min')}</button>
              <button disabled={busy} onClick={() => update(c,'done')}>{L('تمت','Complete')}</button>
              <button disabled={busy} onClick={() => update(c,'cancelled')}>{L('إلغاء','Cancel')}</button>
            </div>}
          </div>)}
        </Card>
        <Card title={L('سجل الصوت · ٢٤ ساعة','Voice log · 24h')}>
          <p className="muted small">{L('آخر ١٠٠ حدث دون تسجيل صوتي','Last 100 events, no recordings')}</p>
          {data.calls.length ? data.calls.map((c,i) => <div className="row between wrap" key={i}>
            {who(c.partner)} <span>{when(c.at)}</span><Badge tone={c.connected?'ok':'warn'}>{c.connected ? L('اتصلت','Connected') : L('محاولة','Attempt')}</Badge>
          </div>) : <p>{L('لم تُسجّل أي مكالمة بعد.','No calls logged yet.')}</p>}
        </Card>
      </div>
    </div>
  </>
}
