import { ATTENTION, TERMINAL } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { href, useRoute } from '../lib/router.js'
import { useApp, useLoad } from '../lib/store.js'
import { Badge, Card, Gate, NothingRead, Partial, StatusBadge, useShortReason } from '../ui/base.js'

export function System() {
  const { api } = useApp()
  const { L, when, duration, num } = useI18n()
  const state = useLoad(async () => {
    const system = await api.system()
    const requests = (await api.records()).requests
    const delayed = requests.state !== 'ok' ? undefined : requests.rows.filter((r) => !TERMINAL.includes(r.status) && !ATTENTION.includes(r.status) && Date.now() - r.updatedAt > 3_600_000)
    return { system, delayed }
  }, [api], 30_000)
  const tone = (s: string) => (s === 'ok' ? 'ok' : s === 'down' || s === 'failed' ? 'bad' : 'warn') as 'ok' | 'bad' | 'warn'
  return (
    <Gate state={state}>
      {({ system, delayed }) => (
        <div className="grid two">
          <Card title={L('الخوادم وقواعد البيانات والقوائم والتكاملات', 'Components')}>
            <ul className="plain">
              {system.components.map((c) => (
                <li key={c.name}>
                  <Badge tone={tone(c.state)}>{c.state}</Badge> <b>{c.name}</b> <span className="muted">{c.detail}{c.latencyMs ? ` · ${duration(c.latencyMs)}` : ''}{c.backlog ? ` · ${L('متراكم', 'backlog')}: ${c.backlog}` : ''}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title={L('العمليات المتأخرة (بلا تحديث > ساعة)', 'Delayed operations (> 1h)')}>
            <p>{delayed ? num(delayed.length) : L('مصدر الطلبات غير متاح', 'Requests source unavailable')}</p>
            <ul className="plain">{delayed?.slice(0, 8).map((r) => <li key={r.id}><a href={href(`/requests/${r.id}`)}>{r.id}</a> <StatusBadge status={r.status} /> {duration(Date.now() - r.updatedAt)}</li>)}</ul>
          </Card>
          <Card title={L('أخطاء النظام', 'System errors')}>
            <ul className="plain">{system.errors.map((e) => <li key={e.code}>{e.code} × {e.count} <span className="muted">{when(e.at)}</span></li>)}</ul>
          </Card>
          <Card title={L('الإصدارات والنسخ الاحتياطية', 'Releases and backups')}>
            <ul className="plain">
              {system.releases.map((r) => <li key={r.name}>{r.name} {r.version}</li>)}
              {system.backups.map((b) => <li key={b.name}>{b.name}: <Badge tone={tone(b.state)}>{b.state === 'unknown' ? L('غير معروف — لا مصدر', 'Unknown — no source') : b.state}</Badge></li>)}
            </ul>
          </Card>
          <Card title={L('المميزات', 'Feature flags')}>
            <ul className="plain">{system.flags.map((f) => <li key={f.name}><Badge tone={f.enabled ? 'ok' : 'mute'}>{f.enabled ? L('مفعّلة', 'On') : L('معطلة', 'Off')}</Badge> <code>{f.name}</code> <span className="muted">{f.note}</span></li>)}</ul>
            <p className="muted small">{L('للقراءة فقط: لا توجد أزرار تعطيل أو حذف أو إعادة تشغيل.', 'Read only: no disable, delete or restart controls.')}</p>
          </Card>
        </div>
      )}
    </Gate>
  )
}

/** One search box over everything the current role may see. */
export function SearchPage() {
  const { api, can, session } = useApp()
  const { L, num } = useI18n()
  const why = useShortReason()
  const q = useRoute().params.q ?? ''
  const groups = [
    { resource: 'requests' as const, title: L('الطلبات', 'Requests'), path: '/requests', allowed: can('requests.view'), off: session.unavailable?.requests },
    { resource: 'users' as const, title: L('المستخدمون', 'Users'), path: '/users', allowed: can('users.view'), off: session.unavailable?.users },
    { resource: 'partners' as const, title: L('الشركاء', 'Partners'), path: '/partners', allowed: can('partners.view'), off: session.unavailable?.partners },
    { resource: 'tickets' as const, title: L('التذاكر', 'Tickets'), path: '/support', allowed: !api.live && can('support.view'), off: session.unavailable?.support },
  ].filter((g) => g.allowed)
  const skipped = groups.filter((g) => g.off)
  const state = useLoad(
    async () => Promise.all(groups.filter((g) => !g.off && q.trim()).map(async (g) => ({ ...g, page: await api.list(g.resource, { q, pageSize: 5 }) }))),
    [api, q, L('a', 'b')],
  )
  return (
    <Gate state={state}>
      {(found) => (
        <>
          {skipped.length > 0 && <p className="muted small">{L('لم يُبحث في', 'Not searched')}: {skipped.map((g) => `${g.title} (${why(g.off!)})`).join('، ')}</p>}
          {found.some((g) => g.page.partial) && <Partial of={found.filter((g) => g.page.partial).map((g) => g.title).join('، ')} />}
          {found.every((g) => !g.page.rows.length && !g.page.cursors?.next) && <div className="empty">{found.some((g) => g.page.partial) ? <NothingRead /> : L('لا نتائج', 'No results')}</div>}
          {found.filter((g) => g.page.rows.length || g.page.cursors?.next).map((g) => (
            <Card key={g.resource} title={`${g.title} (${g.page.total === undefined ? `${num(g.page.rows.length)}+` : num(g.page.total)})`} aside={<a href={href(g.path, { q })}>{L('عرض الكل', 'See all')}</a>}>
              <ul className="plain">
                {g.page.rows.map((row) => (
                  <li key={row.id}><a href={`#${g.path}/${row.id}`}>{row.id}</a> <span className="muted">{'cause' in row ? row.cause : 'name' in row ? row.name : 'need' in row ? row.need : ''}</span></li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}
    </Gate>
  )
}
