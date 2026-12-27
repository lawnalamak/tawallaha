import { MFA_PERMISSIONS, OWNER_ONLY, PERMISSIONS, ROLE_LABELS, ROLES, type Permission, type Role } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { href, useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { ActionButton, Badge, Card, Gate } from '../ui/base.js'
import { ListView } from '../ui/list.js'

function Matrix() {
  const { api, can } = useApp()
  const { L, lang } = useI18n()
  const state = useLoad(() => api.roles(), [api])
  return (
    <Card title={L('الأدوار والصلاحيات', 'Roles and permissions')}>
      <p className="muted small">{L('🔒 = يتطلب مصادقة متعددة العوامل. دور المالك ثابت، وإدارة الموظفين للمالك فقط.', '🔒 = requires MFA. The owner role is fixed; staff management is owner-only.')}</p>
      <Gate state={state}>
        {(matrix) => (
          <div className="scroll">
            <table className="matrix">
              <thead><tr><th>{L('الصلاحية', 'Permission')}</th>{ROLES.map((r) => <th key={r}>{ROLE_LABELS[r][lang]}</th>)}</tr></thead>
              <tbody>
                {PERMISSIONS.map((p: Permission) => (
                  <tr key={p}>
                    <td><code>{p}</code> {MFA_PERMISSIONS.includes(p) && '🔒'}</td>
                    {ROLES.map((role: Role) => {
                      const on = matrix[role].includes(p)
                      const editable = can('staff.manage') && role !== 'owner' && !OWNER_ONLY.includes(p)
                      return (
                        <td key={role}>
                          {editable ? (
                            <ActionButton spec={{ action: 'role.setPermission', targetId: role, value: `${p}:${on ? 'off' : 'on'}`, label: on ? '✓' : '—', title: `${ROLE_LABELS[role][lang]}: ${p} ${on ? L('← إيقاف', '→ off') : L('← تفعيل', '→ on')}` }} />
                          ) : on ? '✓' : '—'}
                        </td>
                      )
                    })}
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

export function StaffPage() {
  const { can, session } = useApp()
  const { L, lang, when } = useI18n()
  const { params } = useRoute()
  const tab = params.tab ?? 'staff'
  const roleOptions = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r][lang] }))
  const tabs: [string, string, boolean][] = [
    ['staff', L('الموظفون', 'Staff'), can('staff.view')],
    ['roles', L('الأدوار', 'Roles'), can('staff.view')],
    ['sessions', L('الجلسات النشطة', 'Sessions'), can('staff.view')],
    ['logins', L('سجل الدخول', 'Logins'), can('staff.view')],
    ['audit', L('سجل العمليات', 'Audit log'), can('audit.view')],
  ]
  return (
    <>
      <div className="row wrap">{tabs.filter((t) => t[2]).map(([key, label]) => <a key={key} className={`chip ${tab === key ? 'on' : ''}`} href={href('/staff', { tab: key })}>{label}</a>)}</div>
      {tab === 'staff' && (
        <>
          {session.basis === 'demo' && can('staff.manage') && <p><ActionButton spec={{ action: 'staff.add', targetId: 'new', label: L('دعوة موظف', 'Invite employee'), input: { label: L('الاسم | البريد | الدور (مثال: viewer)', 'name | email | role') } }} /></p>}
          <ListView
            resource="staff" path="/staff"
            columns={[
              { key: 'name', title: L('الموظف', 'Employee'), render: (s) => `${s.name} (${s.id})` },
              { key: 'email', title: L('البريد', 'Email'), render: (s) => <bdi dir="ltr">{s.email}</bdi> },
              { key: 'role', title: L('الدور', 'Role'), render: (s) => ROLE_LABELS[s.role][lang] },
              { key: 'mfaEnrolled', title: 'MFA', render: (s) => <Badge tone={s.mfaEnrolled ? 'ok' : 'warn'}>{s.mfaEnrolled ? L('مفعّلة', 'On') : L('غير مفعّلة', 'Off')}</Badge> },
              { key: 'active', title: L('الحالة', 'Status'), render: (s) => (!s.active ? L('معطل', 'Disabled') : s.invited ? L('دعوة معلقة', 'Invited') : L('نشط', 'Active')) },
              { key: 'lastLoginAt', title: L('آخر دخول', 'Last login'), render: (s) => when(s.lastLoginAt), sortable: true },
              { key: 'actions', title: L('إجراءات', 'Actions'), render: (s) => can('staff.manage') && s.active && (
                <div className="row">
                  {session.basis === 'demo' && s.invited && <ActionButton spec={{ action: 'staff.reinvite', targetId: s.id, label: L('إعادة إرسال الدعوة', 'Resend invite') }} />}
                  <ActionButton spec={{ action: 'staff.setRole', targetId: s.id, expectedVersion: s.version, label: L('تغيير الدور', 'Change role'), input: { label: L('الدور', 'Role'), options: roleOptions } }} />
                  <ActionButton spec={{ action: 'staff.disable', targetId: s.id, expectedVersion: s.version, label: L('تعطيل', 'Disable'), danger: true }} />
                </div>
              ) },
            ]}
          />
        </>
      )}
      {tab === 'roles' && <Matrix />}
      {tab === 'sessions' && (
        <ListView resource="sessions" path="/staff" base={{}} key="sessions"
          columns={[
            { key: 'staffId', title: L('الموظف', 'Employee'), render: (s) => s.staffId },
            { key: 'device', title: L('الجهاز', 'Device'), render: (s) => s.device },
            { key: 'ip', title: 'IP', render: (s) => s.ip },
            { key: 'startedAt', title: L('بدأت', 'Started'), render: (s) => when(s.startedAt) },
            { key: 'x', title: '', render: (s) => can('staff.manage') && <ActionButton spec={{ action: 'session.revoke', targetId: s.id, label: L('إنهاء الجلسة', 'Revoke'), danger: true }} /> },
          ]}
        />
      )}
      {tab === 'logins' && (
        <ListView resource="logins" path="/staff" key="logins" defaultSort="at"
          columns={[
            { key: 'staffId', title: L('الموظف', 'Employee'), render: (s) => s.staffId },
            { key: 'result', title: L('النتيجة', 'Result'), render: (s) => <Badge tone={s.result === 'ok' ? 'ok' : 'bad'}>{s.result}</Badge> },
            { key: 'ip', title: 'IP', render: (s) => s.ip },
            { key: 'at', title: L('الوقت', 'Time'), render: (s) => when(s.at), sortable: true },
          ]}
        />
      )}
      {tab === 'audit' && (
        <ListView resource="audit" path="/staff" key="audit" defaultSort="at"
          columns={[
            { key: 'at', title: L('الوقت', 'Time'), render: (a) => when(a.at), sortable: true },
            { key: 'actorId', title: L('المنفذ', 'Actor'), render: (a) => `${a.actorId} (${ROLE_LABELS[a.role][lang]})` },
            { key: 'action', title: L('الإجراء', 'Action'), render: (a) => <code>{a.action}</code> },
            { key: 'target', title: L('الهدف', 'Target'), render: (a) => a.target },
            { key: 'reason', title: L('السبب', 'Reason'), render: (a) => a.reason },
            { key: 'result', title: L('النتيجة', 'Result'), render: (a) => <Badge tone={a.result === 'ok' ? 'ok' : 'bad'}>{a.result}</Badge> },
          ]}
        />
      )}
    </>
  )
}
