import { useEffect, useState } from 'react'
import { ApiError, LANGUAGES, languageLabel, type ApiErrorCode, type UserRow, type UserStatus } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { cityOptions } from '../lib/options.js'
import { useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Closed, Facts, Gate, useErrorText } from '../ui/base.js'
import { ListView } from '../ui/list.js'
import { useRequestColumns } from './requests.js'

function UserStatusBadge({ status }: { status?: UserStatus }) {
  const { L } = useI18n()
  const map = { active: ['ok', L('نشط', 'Active')], blocked: ['bad', L('محظور', 'Blocked')], deletion_requested: ['warn', L('طلب حذف', 'Deletion requested')], deleted: ['mute', L('محذوف', 'Deleted')] } as const
  return status ? <Badge tone={map[status][0]}>{map[status][1]}</Badge> : <>—</>
}

export function Users() {
  const { L, num, usd, when } = useI18n()
  const { can } = useApp()
  return (
    <>
      <ListView
        resource="users" path="/users" defaultSort="lastActiveAt" rowLink={(u) => `#/users/${u.id}`}
        presets={[
          { label: L('طلبات الخصوصية والحذف', 'Privacy requests'), params: { status: 'deletion_requested' }, needs: ['status'] },
          { label: L('رصد إساءة الاستخدام', 'Abuse signals'), params: { abusive: 'yes' }, needs: ['abusive'] },
          { label: L('لديهم شكاوى', 'With complaints'), params: { complained: 'yes' }, needs: ['complained'] },
        ]}
        filters={[
          { key: 'status', label: L('الحالة', 'Status'), options: [['active', L('نشط', 'Active')], ['blocked', L('محظور', 'Blocked')], ['deletion_requested', L('طلب حذف', 'Deletion')], ['deleted', L('محذوف', 'Deleted')]] },
          { key: 'city', label: L('مدينة الحساب', 'Account city'), options: cityOptions },
          { key: 'requestCity', label: L('مدينة الطلب', 'Request city'), options: cityOptions },
          { key: 'language', label: L('اللغة', 'Language'), options: Object.entries(LANGUAGES) },
        ]}
        columns={[
          { key: 'id', title: L('المستخدم', 'User'), render: (u) => u.id },
          { key: 'channel', title: L('القناة','Channel'), render: (u) => u.id.startsWith('wa_') ? L('واتساب','WhatsApp') : L('التطبيق','App') },
          { key: 'status', title: L('الحالة', 'Status'), render: (u) => <UserStatusBadge status={u.status} /> },
          { key: 'phone', title: L('الجوال', 'Phone'), render: (u) => <bdi dir="ltr">{u.phone || L('غير مسجّل','Not provided')}</bdi> },
          { key: 'city', title: L('مدينة الحساب', 'Account city'), render: (u) => u.city || L('غير محددة','Not provided'), sortable: true },
          { key: 'requestCity', title: L('مدينة الطلب','Request city'), render: (u) => u.requestCity || '—' },
          { key: 'language', title: L('اللغة', 'Language'), render: (u) => (u.language ? languageLabel(u.language) : '—') },
          { key: 'requests', title: L('الطلبات', 'Requests'), render: (u) => num(u.requests), sortable: true },
          ...(can('finance.view') ? [{ key: 'costUsd', title: L('التكلفة', 'Cost'), render: (u: UserRow) => usd(u.costUsd), sortable: true }] : []),
          { key: 'lastActiveAt', title: L('آخر نشاط', 'Last active'), render: (u) => when(u.lastActiveAt), sortable: true },
        ]}
      />
    </>
  )
}

export function Reveal({ userId }: { userId: string }) {
  const { api, can, session } = useApp()
  const { L } = useI18n()
  const text = useErrorText()
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState<{ name: string; phone: string }>()
  const [error, setError] = useState<ApiErrorCode>()
  useEffect(() => {
    if (!shown) return
    const timer = window.setTimeout(() => setShown(undefined), 30000)
    const hide = () => { if (document.hidden) setShown(undefined) }
    document.addEventListener('visibilitychange', hide)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', hide) }
  }, [shown])
  if (session.role !== 'owner' || !can('pii.reveal') || session.unavailable?.reveal) return null
  if (shown)
    return (
      <p className="callout">
        {shown.name || L('الاسم غير مسجّل','Name not provided')} · <bdi dir="ltr">{shown.phone || L('الرقم غير مسجّل','Phone not provided')}</bdi> <button onClick={() => setShown(undefined)}>{L('إخفاء', 'Hide')}</button>
      </p>
    )
  return (
    <div className="row wrap">
      <input value={reason} maxLength={160} onChange={(e) => setReason(e.target.value)} placeholder={L('سبب كشف البيانات', 'Reason to reveal')} aria-label={L('سبب كشف البيانات', 'Reason to reveal')} />
      <button
        disabled={reason.trim().length < 5}
        onClick={() => api.revealContact(userId, reason).then(result => { setShown(result); setReason(''); setError(undefined) }, (e: unknown) => setError(e instanceof ApiError ? e.code : 'server'))}
      >
        {L('كشف الاسم والهاتف', 'Reveal contact')}
      </button>
      {error && <span className="error">{text(error)}</span>}
    </div>
  )
}

export function UserPage({ id }: { id: string }) {
  const { api, can, session } = useApp()
  const { L, num, usd, when } = useI18n()
  const { params } = useRoute()
  const columns = useRequestColumns()
  const state = useLoad(async () => {
    const user = (await api.list('users', { filters: { id } })).rows[0]
    const tickets = !api.live && can('support.view') && !session.unavailable?.support ? (await api.list('tickets', { filters: { subjectId: id } })).rows : undefined
    return { user, tickets }
  }, [api, id])
  return (
    <Gate state={state}>
      {({ user, tickets }) =>
        !user ? (
          <div className="empty">{L('المستخدم غير موجود', 'User not found')}</div>
        ) : (
          <>
            <div className="grid two">
              <Card title={<>{user.id} <UserStatusBadge status={user.status} /></>}>
                <Facts items={[
                  [L('الاسم', 'Name'), <span className="muted">{L('مخفي افتراضيًا', 'Hidden by default')}</span>],
                  [L('الهاتف', 'Phone'), <bdi dir="ltr">{user.phone ?? '—'}</bdi>],
                  [L('اللغة', 'Language'), user.language ? languageLabel(user.language) : '—'],
                  [L('البلد والمدينة', 'Country / city'), [user.country, user.city].filter(Boolean).join(' — ') || '—'],
                  [L('مدينة الطلب','Request city'), user.requestCity || '—'],
                  [L('انضم', 'Joined'), when(user.createdAt)],
                ]} />
                <Reveal key={user.id} userId={user.id} />
                {session.unavailable?.recordActions ? <p className="muted small" data-testid="read-only">{L('للقراءة فقط: لا إجراءات على السجلات في هذا الخادم بعد.', 'Read only: this server has no actions on records yet.')}</p> : (
                <div className="row wrap">
                  {can('users.block') && user.status === 'active' && <ActionButton spec={{ action: 'user.block', targetId: user.id, expectedVersion: user.version, label: L('حظر', 'Block'), danger: true }} />}
                  {can('users.block') && user.status === 'blocked' && <ActionButton spec={{ action: 'user.unblock', targetId: user.id, expectedVersion: user.version, label: L('رفع الحظر', 'Unblock') }} />}
                  {can('privacy.manage') && user.status === 'deletion_requested' && <ActionButton spec={{ action: 'user.delete', targetId: user.id, expectedVersion: user.version, label: L('تنفيذ الحذف', 'Delete data'), danger: true }} />}
                </div>
                )}
              </Card>
              <Card title={L('الاستخدام والتقييم', 'Usage and ratings')}>
                <Facts items={[
                  [L('الطلبات', 'Requests'), num(user.requests)],
                  [L('التكلفة', 'Cost'), can('finance.view') ? usd(user.costUsd) : L('غير مصرح', 'Restricted')],
                  [L('التقييم', 'Rating'), num(user.rating)],
                  [L('الشكاوى', 'Complaints'), num(user.complaints)],
                  [L('مؤشرات الإساءة', 'Abuse flags'), num(user.abuseFlags)],
                  [L('التفضيلات المحفوظة', 'Saved preferences'), user.preferences ? user.preferences.join('، ') || L('لا يوجد', 'None') : '—'],
                ]} />
                {tickets && <ul className="plain">{tickets.map((t) => <li key={t.id}><a href={`#/support/${t.id}`}>{t.id} — {t.cause}</a></li>)}</ul>}
              </Card>
            </div>
            <Card title={L('سجل الطلبات', 'Request history')}>
              {session.unavailable?.requests ? <Closed why={session.unavailable.requests} /> : <ListView resource="requests" path={`/users/${id}`} columns={columns} base={{ userId: id }} defaultSort="createdAt" rowLink={(r) => `#/requests/${r.id}`} pageSize={10} key={params.page} />}
            </Card>
          </>
        )
      }
    </Gate>
  )
}
