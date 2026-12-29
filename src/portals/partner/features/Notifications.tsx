import { useApp, useWorkspace } from '../app/context'
import { href } from '../app/router'
import { fill } from '../i18n'
import { AlertSettings } from './AlertSettings'
import { Badge, Button, Empty, PageHead } from '../ui/core'

export function Notifications() {
  const { t, f } = useApp()
  const { ws, act, performs } = useWorkspace()
  const unread = ws.notifications.filter((n) => !n.read)
  const records = performs('read_notifications')
  const read = (ids: string[]) =>
    records && ids.length && act({ type: 'read_notifications', ids }, '')
  return (
    <div className="page">
      <PageHead title={t.notifications.title}>
        {unread.length > 0 && (
          <>
            <Badge tone="attention">{fill(t.notifications.unread, { n: unread.length })}</Badge>
            {records && (
              <Button compact onClick={() => read(unread.map((n) => n.id))}>
                {t.notifications.markAll}
              </Button>
            )}
          </>
        )}
      </PageHead>
      <AlertSettings />
      {ws.notifications.length === 0 ? (
        <Empty>{t.notifications.empty}</Empty>
      ) : (
        <ul className="requests">
          {ws.notifications.map((n) => (
            <li key={n.id}>
              <a
                className="request-row"
                href={n.requestId ? href(`requests/${n.requestId}`) : href('business')}
                onClick={() => !n.read && read([n.id])}
              >
                <h3 style={{ fontWeight: n.read ? 400 : 700 }}>{t.business[`n_${n.kind}`]}</h3>
                <span className="meta">{f.relative(n.at)}</span>
                {!n.read && (
                  <span className="side">
                    <span className="count" aria-hidden>
                      1
                    </span>
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
