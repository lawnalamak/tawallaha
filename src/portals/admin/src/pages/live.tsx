import type { LiveSection, LiveReport } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Facts, Gate, StatusBadge } from '../ui/base.js'

export function Live({ section }: { section: LiveSection }) {
  const { api, refresh, can } = useApp()
  const { L, when } = useI18n()
  const state = useLoad(() => api.live!(section), [api, section], 30_000)
  return <Gate state={state}>{data => <>
    <div className="row between wrap">
      <span className="muted small">{L('آخر تحديث', 'Last refresh')} {when(data.at)}</span>
      {['home','comms'].includes(section) && can('partners.view') && can('requests.view') && can('comms.view') && api.switchboard &&
        <a className="chip on" href="#/pbx">{L('السنترال السحابي','Cloud PBX')}</a>}
      <button onClick={refresh} disabled={state.loading}>{L('تحديث الآن', 'Refresh now')}</button>
    </div>
    <div className="row wrap">
      {(['channel','app','portal'] as const).map(key => {
        const name = key === 'channel' ? L('واتساب','WhatsApp') : key === 'app' ? L('تطبيق الأفراد','Personal app') : L('بوابة الشركاء','Partner portal')
        return data.sources[key] === undefined ? null : <Badge key={key} tone={data.sources[key] ? 'ok' : 'bad'}>
          {name} · {data.sources[key] ? L('تمت القراءة','Read') : L('القراءة غير مكتملة','Incomplete read')}
        </Badge>
      })}
    </div>
    <Report section={section} data={data} />
  </>}</Gate>
}

function Report({ section, data }: { section: LiveSection; data: LiveReport }) {
  const { L, num, when } = useI18n()
  const { can } = useApp()
  const stats = data.stats
  const metric = (key: string) => typeof stats[key] === 'number' ? num(stats[key]) : L('غير متاح','Unavailable')
  const setting = (key: string) => stats[key] === undefined ? L('تعذرت القراءة','Unknown') : stats[key] ? L('مفعّل','Enabled') : L('غير مفعّل','Off')
  const sender = stats.sender === 'payment' ? L('ميتا أبلغت عن مشكلة دفع (131042)','Meta billing issue (131042)')
    : stats.sender === 'blocked' ? L('الإرسال محظور لدى ميتا','Blocked by Meta')
    : stats.sender === 'limited' ? L('الإرسال محدود لدى ميتا','Limited by Meta')
    : stats.sender === 'available' ? L('متاح لدى ميتا','Available at Meta') : L('تعذّر التأكد من ميتا','Unconfirmed by Meta')
  const tile = (key: string, label: string, path: string) =>
    <a className="kpi" href={'#/' + path}><span>{label}</span><strong className={stats[key] === undefined ? 'gap' : undefined}>{metric(key)}</strong></a>
  const scope = <p className="muted small">{L('يشمل النشاط آخر ٣٢ محادثة واتساب و٤٠ حسابًا نشطًا في التطبيق خلال ٢٤ ساعة من بدء الربط، وبحد أقصى ٢٥ طلبًا لكل حساب في التطبيق. تُحسب القناتان بشكل مستقل.',
    'Recent activity covers up to 32 WhatsApp chats and 40 app accounts active in the past 24 hours since connection, up to 25 requests per app account. Channels are counted separately.')}</p>
  const channel = <Card title={L('إرسال واتساب','WhatsApp sending')} aside={can('comms.view') && section !== 'comms' && <a href="#/comms">{L('التفاصيل','Details')}</a>}>
    <Facts items={[
      [L('حالة الحساب لدى ميتا','Meta account'), <Badge tone={stats.sender === 'available' ? 'ok' : 'warn'}>{sender}</Badge>],
      [L('الرد الآلي','Auto-reply'), setting('assistant')],
      [L('إعداد رمز التحقق','Verification setup'), setting('otp')],
      [L('رسائل واردة','Incoming messages'), metric('incoming')],
      [L('ردود المحادثات التي وصلت','Chat replies delivered'), metric('delivered')],
      [L('ردود تعذّر تسليمها','Chat replies failed'), metric('failed')],
      [L('رموز تأكّد تسليمها','Codes delivered'), metric('deliveredCodes')],
      [L('عمليات تحقق مؤكدة','Verified codes'), metric('verifiedCodes')],
      [L('آخر تسليم أكّده واتساب','Latest WhatsApp delivery'), typeof stats.lastDelivery === 'number' ? when(stats.lastDelivery) : L('لا يوجد إيصال مسجّل','No receipt logged')],
      [L('آخر إدخال صحيح للرمز','Last valid code entry'), typeof stats.lastVerification === 'number' ? when(stats.lastVerification) : '—'],
    ]}/>
    <p className="small muted">{L('حالة ميتا قد تتأخر ١٥ دقيقة. تفعيل الإرسال لا يضمن وصول الرمز.', 'Meta status can lag by 15 minutes. Configuration does not confirm receipt.')}</p>
  </Card>
  if (section === 'home') return <>
    <div className="kpis">
      {can('requests.view') && tile('requests', L('الطلبات الظاهرة','Visible requests'),'requests')}
      {can('requests.view') && tile('urgent', L('تحتاج تدخلًا','Needs attention'),'urgent')}
      {can('users.view') && tile('people', L('سجل الأفراد','People directory'),'users')}
      {can('users.view') && <div className="kpi"><span>{L('نشطون خلال يوم','Active in 24h')}</span><strong>{metric('activePeople')}</strong></div>}
      {can('partners.view') && tile('partners', L('شركاء البوابة','Portal partners'),'partners')}
      {can('partners.view') && tile('available', L('يستقبلون الطلبات','Receiving requests'),'partners?available=true')}
    </div>
    {scope}
    <div className="grid two">
      {can('requests.view') && <Recent />}
      {can('comms.view') && channel}
      {can('partners.view') && <Card title={L('بوابة الشركاء','Partner portal')} aside={<a href="#/partners">{L('فتح السجل','Open directory')}</a>}>
        <Facts items={[
          [L('بانتظار التوثيق','Pending verification'), <a href="#/partners?status=pending">{metric('pending')}</a>],
          [L('يستقبلون الطلبات','Receiving requests'), <a href="#/partners?available=true">{metric('available')}</a>],
        ]} />
      </Card>}
      {can('staff.view') && <Card title={L('إدارة الفريق','Team access')}><div className="row wrap">
        <a className="chip" href="#/staff">{L('الموظفون','Staff')}</a>
        <a className="chip" href="#/staff?tab=roles">{L('الصلاحيات','Roles')}</a>
        <a className="chip" href="#/staff?tab=sessions">{L('الجلسات النشطة','Sessions')}</a>
        {can('audit.view') && <a className="chip" href="#/staff?tab=audit">{L('سجل العمليات','Audit log')}</a>}
      </div></Card>}
      {can('finance.view') && !can('requests.view') && <a className="kpi" href="#/finance">{L('عرض أسعار الشركاء','View quoted prices')}</a>}
    </div>
  </>
  if (section === 'comms') return <>
    <div className="grid two">{channel}
      <Card title={L('رموز واتساب · آخر ٢٤ ساعة','WhatsApp codes in 24 hours')}>
        <Facts items={[
          [L('محاولات الإرسال المسجّلة','Recorded attempts'), metric('codeAttempts')],
          [L('بانتظار تأكيد التسليم','Awaiting delivery receipt'), metric('pendingCodes')],
          [L('تعذّر التسليم','Failed'), metric('failedCodes')],

        ]}/>
        <p className="muted small">{L('التسليم يؤكده واتساب. يشمل عدّاد التحقق أي رمز ثبت استخدامه خلال الفترة، حتى لو لم يُحفظ إيصال تسليمه.', 'WhatsApp confirms delivery. Verification records a correct code. The same attempt can count in both.')}</p>
      </Card>
    </div>
    <Card title={L('سجل رموز التحقق','Verification history')}>
      {data.priorProofs?.map(row => <div className="callout" key={row.partnerId}>
        <div className="row wrap">
          <Badge tone="ok">{L('تم التحقق قبل بدء السجل','Verified before tracking')}</Badge>
          <bdi dir="ltr">{row.phone}</bdi><strong>{row.city}</strong><span>{when(row.at)}</span>
          <a href={'#/partners/'+row.partnerId}>{L('ملف الشريك','Partner profile')}</a>
        </div>
        <span className="muted small">{L('استُخدم رمز صحيح. وقت تسليم واتساب غير محفوظ لهذه المحاولة.','Correct code entered. WhatsApp delivery time was not retained for this attempt.')}</span>
      </div>)}
      {!data.codes ? <p role="alert">{L('تعذّرت قراءة سجل الرموز. جرّب التحديث.','Could not read the code history. Refresh to retry.')}</p> :
        !data.codes.length ? <p>{L('لا توجد محاولات جديدة في فترة التتبع.','No attempts recorded since tracking began within the last 24 hours.')}</p> :
        <div className="scroll"><table>
          <thead><tr>{[L('وقت الطلب','Requested'),L('الجوال','Phone'),L('الشريك','Partner'),L('المدينة','City'),L('التسليم','Delivery'),L('التحقق','Verification')].map(v => <th key={v}>{v}</th>)}</tr></thead>
          <tbody>{data.codes.map((c,i) => {
            const delivered = c.status === 'read' || c.status === 'delivered'
            const label = c.status === 'read' ? L('قُرئ','Read') : delivered ? L('وصل','Delivered') :
              c.status === 'failed' ? L('فشل','Failed') : c.status === 'sent' ? L('أُرسل','Sent') :
              c.status === 'accepted' ? L('قبله واتساب','Accepted') : L('غير مؤكد','Unconfirmed')
            return <tr key={c.at+'-'+i}>
              <td>{when(c.at)}</td><td><bdi dir="ltr">•••• {c.suffix}</bdi></td>
              <td>{c.partnerId ? <a href={'#/partners/'+c.partnerId}>{L('ملف الشريك','Partner profile')}</a> : '—'}</td>
              <td>{c.city || '—'}</td>
              <td><Badge tone={delivered ? 'ok' : c.status === 'failed' ? 'bad' : 'warn'}>{label}</Badge> {c.deliveredAt || c.failedAt ? when(c.deliveredAt || c.failedAt) : ''}</td>
              <td>{c.verifiedAt ? <><Badge tone="ok">{L('تم التحقق','Verified')}</Badge> {when(c.verifiedAt)}</> : L('لم يُسجّل','Not recorded')}</td>
            </tr>
          })}</tbody>
        </table></div>}
      {can('partners.view') && <p><a href="#/partners">{L('افتح ملف الشريك لمراجعة آخر تحقق من جواله','Check the partner profile for previous phone verification')}</a></p>}
      <p className="muted small">{L('يشمل السجل المحاولات الجديدة حتى بعد انتهاء صلاحية الرمز. قد يظهر تحقق أقدم بلا تفاصيل التسليم.', 'New attempts remain visible after expiry. Earlier verifications may lack delivery details.')}</p>
    </Card>{scope}
  </>
  if (section === 'system' || section === 'ai') return <>
    <div className="grid two">
      {section === 'system' && <Card title={L('ربط الخدمات','Integrations')}><Facts items={[
        [L('بريد الأفراد','App email'),setting('email')], [L('ربط الحساب بواتساب','WhatsApp linking'),setting('link')],
        [L('عروض الشركاء','Provider offers'),setting('providers')], [L('جهات متاحة في شبكة واتساب','Available on WhatsApp network'),metric('network')],
      ]}/></Card>}
      <Card title={L('إعدادات المساعد','Assistant configuration')}><Facts items={[
        [L('مساعد واتساب','WhatsApp AI'),setting('channelAi')],[L('مساعد التطبيق','App AI'),setting('appAi')],
        [L('البحث','Search'),setting('search')],[L('الوسائط','Media'),setting('media')],
        [L('بانتظار الرد في واتساب','Pending in WhatsApp'),metric('channelQueue')],
        [L('بانتظار الرد في التطبيق','Pending in app'),metric('appQueue')],
      ]}/></Card>
      {section === 'system' && channel}
    </div>{scope}
  </>
  if (section === 'finance') return <Card title={L('أسعار العروض الواردة للتطبيق','Quotes in the app')}>
    <p>{L('الأسعار مقدمة من الشركاء. لا توجد بيانات تحصيل أو فواتير مرتبطة.', 'These are quoted prices. Payments and invoices are not connected.')}</p>
    {data.prices?.length ? <ul className="plain">{data.prices.map((p,i) => <li key={i}>{when(p.at)} · {p.kind === 'visit' ? L('زيارة','Visit') : L('إجمالي العرض','Quote')} · <bdi>{p.price} {p.currency}</bdi></li>)}</ul> :
      <p className="muted">{data.prices ? L('ما فيه عروض بأسعار ضمن النشاط الظاهر.','No prices in recent activity.') : L('تعذرت قراءة العروض.','Quotes unavailable.')}</p>}
    {scope}
  </Card>
  const feedback = data.feedback
  return <Card title={L('بلاغات وتقييمات التطبيق','App reports and ratings')}>
    {feedback?.length ? <>
      <div className="row wrap"><Badge tone="warn">{L('بلاغات','Reports')} {num(feedback.filter(r => r.kind === 'report').length)}</Badge>
        <Badge tone="info">{L('تقييمات','Ratings')} {num(feedback.filter(r => r.kind === 'rating').length)}</Badge></div>
      <ul className="plain">{feedback.map((r,i) => <li key={i}>{when(r.at)} · {r.kind === 'report' ? L('بلاغ على رد','Reported reply') : L('تقييم','Rating') + ' ' + num(r.stars) + '/5'}</li>)}</ul>
    </> : <p>{feedback ? L('ما وصل أي بلاغ أو تقييم من التطبيق حتى الآن.','No feedback in the inbox.') : L('تعذرت قراءة البلاغات.','Feedback unavailable.')}</p>}
    <p className="small muted">{L('آخر ٥٠٠ بلاغ وتقييم دون نصوص المحادثات.','Latest 500 entries without message text.')}</p>
  </Card>
}

function Recent() {
  const { api } = useApp()
  const { L, when } = useI18n()
  const state = useLoad(() => api.list('requests', { sort: 'createdAt', dir: 'desc', pageSize: 5 }), [api], 30_000)
  return <Card title={L('أحدث الطلبات','Latest requests')} aside={<a href="#/requests">{L('كل الطلبات الظاهرة','View recent requests')}</a>}>
    <Gate state={state}>{p => p.rows.length ? <ul className="plain">{p.rows.map(r =>
      <li key={r.id}><a href={'#/requests/' + r.id}><bdi>{r.id.slice(-8)}</bdi> · {when(r.createdAt)}</a> <StatusBadge status={r.status}/></li>
    )}</ul> : <p className="muted">{L('ما ظهر طلب جديد في النشاط المقروء. المحادثة تظهر كطلب عند وجود إجراء مثل طلب عرض سعر.', 'No requests in the visible activity. A chat needs a request action to appear here.')}</p>}</Gate>
  </Card>
}

export function LiveRequest({ id }: { id: string }) {
  const { api, can } = useApp()
  const { L, num, when } = useI18n()
  const state = useLoad(() => api.request(id), [api, id], 30_000)
  return <Gate state={state}>{r => <>
    <div className="row wrap"><a href="#/requests">{L('كل الطلبات','All requests')}</a> <StatusBadge status={r.status} />
      {can('partners.view') && can('comms.view') && api.switchboard && <a className="chip" href={'#/pbx?request='+r.id}>{L('متابعة في السنترال','Follow up in PBX')}</a>}</div>
    <Card title={<bdi>{r.id}</bdi>}><Facts items={[
      [L('القناة','Channel'), r.id.startsWith('wr_') ? L('واتساب','WhatsApp') : L('تطبيق الأفراد','Personal app')],
      [L('وقت الطلب','Created'), when(r.createdAt)],
      [L('العروض','Offers'), num(r.offersCount)],
      ...(r.userId && can('users.view') ? [[L('الحساب','Account'), <a href={'#/users/' + r.userId}><bdi>{r.userId}</bdi></a>] as [string, React.ReactNode]] : []),
    ]}/></Card>
    {r.detail === 'failed' && <p role="alert">{L('تعذرت قراءة التفاصيل.','Details unavailable.')}</p>}
    {!!r.offers?.length && <Card title={L('العروض الواردة','Offers')}><ul className="plain">{r.offers.map((o,i) =>
      <li key={i}><bdi>{o.price} {o.currency}</bdi> · {when(o.at)} {o.withdrawn && L('مسحوب','Withdrawn')}</li>)}</ul></Card>}
    {!!r.approvals?.length && <Card title={L('الموافقات','Approvals')}><ul className="plain">{r.approvals.map((o,i) =>
      <li key={i}>{o.decision === 'approved' ? L('وافق','Approved') : o.decision === 'rejected' ? L('رفض','Declined') : L('بانتظار الموافقة','Pending')} · {when(o.at)}</li>)}</ul></Card>}
  </>}</Gate>
}
