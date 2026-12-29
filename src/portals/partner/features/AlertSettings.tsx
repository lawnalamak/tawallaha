import { useState } from 'react'
import { setSound, soundOn, systemAlerts } from '../app/alerts'
import { useApp } from '../app/context'
import { Button } from '../ui/core'

/** How this device announces what arrives. Permission is only asked for after saying why. */
export function AlertSettings() {
  const { t } = useApp()
  const [sound, setOn] = useState(soundOn)
  const [permission, setPermission] = useState(() =>
    systemAlerts() ? Notification.permission : null,
  )
  return (
    <section className="alert-settings">
      <button
        type="button"
        role="switch"
        aria-checked={sound}
        className="duty-switch"
        onClick={() => {
          setSound(!sound)
          setOn(!sound)
        }}
      >
        <span className="duty-knob" aria-hidden />
        {t.notifications.sound}
      </button>
      {permission === 'default' && (
        <>
          <p className="muted small">{t.notifications.browserWhy}</p>
          <Button compact onClick={async () => setPermission(await Notification.requestPermission())}>
            {t.notifications.enable}
          </Button>
        </>
      )}
      {permission === 'granted' && <p className="muted small">{t.notifications.enabled}</p>}
      {permission === 'denied' && <p className="muted small">{t.notifications.blocked}</p>}
    </section>
  )
}
