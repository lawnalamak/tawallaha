import { useApp, useLoad } from '../lib/store.js'
import { useI18n } from '../lib/i18n.js'
import { href } from '../lib/router.js'
import { Card, Gate } from '../ui/base.js'

// When no business feeds are connected, show live identity records instead of
// a grid of blank sales and customer KPIs. No background session renewal.
export function OwnerHome() {
  const { api, refresh, session, can } = useApp()
  const { L, num, when } = useI18n()
  const data = useLoad(async () => {
    const [staff, sessions, logins] = await Promise.all([
      api.list('staff', { pageSize: 1 }),
      api.list('sessions', { pageSize: 1 }),
      api.list('logins', { pageSize: 5, sort: 'at', dir: 'desc' }),
    ])
    return { staff, sessions, logins }
  }, [api])
  return (
    <>
      <Card
        title={L('دخول الإدارة', 'Admin access')}
        aside={
          <button onClick={refresh} disabled={data.loading}>
            {L('تحديث', 'Refresh')}
          </button>
        }
      >
        <Gate state={data}>
          {({ staff, sessions, logins }) => (
            <>
              <div className="kpis">
                <a className="kpi" href="#/staff">
                  <span>{L('حسابات الفريق', 'Team accounts')}</span>
                  <strong>{num(staff.total)}</strong>
                </a>
                <a className="kpi" href={href('/staff', { tab: 'sessions' })}>
                  <span>{L('الجلسات النشطة', 'Active sessions')}</span>
                  <strong>{num(sessions.total)}</strong>
                </a>
              </div>
              <p className="muted">
                {L('آخر تحديث', 'Last updated')} {when(data.at)} ·{' '}
                {L('تنتهي جلستك بحد أقصى في', 'Session expires by')} {when(session.expiresAt)}
              </p>
              <div className="row wrap">
                <a className="chip" href={href('/staff', { tab: 'roles' })}>
                  {L('الأدوار والصلاحيات', 'Roles and permissions')}
                </a>
                {can('audit.view') && (
                  <a className="chip" href={href('/staff', { tab: 'audit' })}>
                    {L('سجل العمليات', 'Audit log')}
                  </a>
                )}
              </div>
              <h2>{L('آخر محاولات الدخول', 'Recent sign-in attempts')}</h2>
              <ul className="plain">
                {logins.rows.map((row) => (
                  <li key={row.id}>
                    <span>
                      {row.result === 'ok'
                        ? L('دخول ناجح', 'Signed in')
                        : row.result === 'mfa_failed'
                          ? L('تعذّر التحقق', 'Verification failed')
                          : L('تعذّر الدخول', 'Sign-in failed')}
                    </span>
                    <span className="muted"> · {when(row.at)}</span>
                  </li>
                ))}
              </ul>
              <a href={href('/staff', { tab: 'logins' })}>{L('عرض سجل الدخول', 'View sign-in log')}</a>
            </>
          )}
        </Gate>
      </Card>
      <p className="muted">
        {L(
          'بيانات الطلبات والأفراد والشركاء غير مربوطة بهذه اللوحة حتى الآن.',
          'Orders, people and partners are not connected yet.',
        )}
      </p>
    </>
  )
}
