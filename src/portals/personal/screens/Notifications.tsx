import { useStore } from '../data/store'
import { go } from '../lib/router'
import { useAct } from '../ui/actions'
import { Empty, Page } from '../ui/common'
import { usePrefs } from '../ui/prefs'

export function Notifications() {
  const { t, fmt } = usePrefs()
  const { data } = useStore()
  const act = useAct()
  const items = data?.notifications ?? []
  return (
    <Page
      title={t('notifications')}
      back="/"
      actions={
        items.some((n) => !n.read) && (
          <button className="link" onClick={() => void act({ type: 'notification.read' })}>
            {t('markAll')}
          </button>
        )
      }
    >
      {items.length ? (
        <ul className="rows notifications">
          {items.map((n) => (
            <li key={n.id} className={n.read ? '' : 'unread'}>
              <button
                onClick={() => {
                  void act({ type: 'notification.read', notificationId: n.id })
                  go('/requests/' + n.requestId)
                }}
              >
                <b>{t(`nt_${n.type}`)}</b>
                <span dir="auto">{n.title}</span>
                <time>{fmt.short(n.at)}</time>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{t('noNotifications')}</Empty>
      )}
    </Page>
  )
}
